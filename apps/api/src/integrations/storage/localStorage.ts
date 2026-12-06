// Uploaded files on the local disk (architecture § 7: no object store needed for one
// machine). Layout under STORAGE_DIR:
//   .incoming/<random>          uploads in progress (multer writes here)
//   <userId>/<uuid>.<ext>       stored files; the path is the document's storage_key
// A key is built only by this module, from IDs, never from the uploaded filename, and
// every key is checked against that pattern before it touches the disk, so a bad value
// in the database can't point outside STORAGE_DIR. The AI service reads the same
// folder (read-only) and makes the same check.
import { randomUUID } from 'node:crypto';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY_PATTERN = new RegExp(`^${UUID}/${UUID}\\.(pdf|txt|md)$`);

export type FileStorage = {
  /** Where multer puts uploads in progress (same disk, so moving a file is a rename). */
  incomingDir: string;
  /** Moves a checked upload into place and returns its storage key. */
  store(tempPath: string, userId: string, extension: 'pdf' | 'txt' | 'md'): Promise<string>;
  open(key: string): ReadStream;
  /** Deletes a stored file; a file that is already gone is fine. */
  remove(key: string): Promise<void>;
  /** Deletes an upload in progress (after a refused upload); missing is fine. */
  discardIncoming(tempPath: string): Promise<void>;
};

export function createLocalStorage(rootDir: string): FileStorage {
  const root = resolve(rootDir);
  const incomingDir = join(root, '.incoming');

  function pathOf(key: string): string {
    const full = resolve(root, key);
    if (!KEY_PATTERN.test(key) || !full.startsWith(root + sep)) {
      throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
    }
    return full;
  }

  return {
    incomingDir,
    async store(tempPath, userId, extension) {
      const key = `${userId}/${randomUUID()}.${extension}`;
      const target = pathOf(key);
      await mkdir(resolve(target, '..'), { recursive: true });
      await rename(tempPath, target);
      return key;
    },
    open: (key) => createReadStream(pathOf(key)),
    remove: (key) => rm(pathOf(key), { force: true }),
    async discardIncoming(tempPath) {
      const full = resolve(tempPath);
      if (!full.startsWith(incomingDir + sep)) throw new Error('Not an incoming upload');
      await rm(full, { force: true });
    },
  };
}
