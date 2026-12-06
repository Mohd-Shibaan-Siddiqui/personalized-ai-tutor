import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { beforeEach, describe, expect, it } from 'vitest';
import { createLocalStorage, type FileStorage } from './localStorage.js';

let storage: FileStorage;
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'storage-'));
  storage = createLocalStorage(root);
  await mkdir(storage.incomingDir); // multer creates it in the app
});

async function incoming(content: string) {
  const path = join(storage.incomingDir, randomUUID());
  await writeFile(path, content);
  return path;
}

describe('local file storage', () => {
  it('moves an upload to {userId}/{uuid}.{ext}, reads it back, deletes it', async () => {
    const userId = randomUUID();
    const temp = await incoming('hello');
    const key = await storage.store(temp, userId, 'txt');
    expect(key).toMatch(new RegExp(`^${userId}/[0-9a-f-]{36}\\.txt$`));
    expect(existsSync(temp)).toBe(false);
    expect(await readFile(join(root, key), 'utf8')).toBe('hello');
    expect(await text(storage.open(key))).toBe('hello');
    await storage.remove(key);
    await storage.remove(key); // already gone: fine
    expect(existsSync(join(root, key))).toBe(false);
  });

  it('refuses keys that are not {uuid}/{uuid}.{ext}: no way out of the folder', () => {
    for (const key of [
      '../secret.txt',
      `${randomUUID()}/../../x.pdf`,
      '/etc/passwd',
      `${randomUUID()}/${randomUUID()}.exe`,
      'C:\\Windows\\win.ini',
      `${randomUUID()}/${randomUUID()}xpdf`, // the dot before the extension is required
    ]) {
      expect(() => storage.open(key), key).toThrow(/Invalid storage key/);
    }
  });

  it('discards only files inside .incoming', async () => {
    const temp = await incoming('x');
    await storage.discardIncoming(temp);
    expect(existsSync(temp)).toBe(false);
    await expect(storage.discardIncoming(join(root, 'other'))).rejects.toThrow(/incoming/);
  });
});
