import { createHash } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFile, displayName, kindFromName, titleFromName } from './fileCheck.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'filecheck-'));
});

async function file(name: string, content: Buffer | string) {
  const path = join(dir, name);
  await writeFile(path, content);
  return path;
}

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (e: { code?: string }) => e.code,
  );

describe('checkFile', () => {
  it('accepts a PDF by its header and reports size and SHA-256', async () => {
    const path = await file('a.pdf', '%PDF-1.7\n...');
    expect(await checkFile(path, 'Syllabus.PDF')).toEqual({
      extension: 'pdf',
      mimeType: 'application/pdf',
      sizeBytes: 12,
      sha256: createHash('sha256').update('%PDF-1.7\n...').digest('hex'),
    });
  });

  it('refuses a .pdf whose content is not a PDF (415)', async () => {
    const path = await file('fake.pdf', 'MZ\u0090\u0000 an executable');
    expect(await code(checkFile(path, 'fake.pdf'))).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('accepts UTF-8 text and Markdown, including characters split across chunks', async () => {
    const long = 'डेटाबेस प्रबंधन '.repeat(20_000); // > 64 KiB: several read chunks
    const path = await file('notes.md', long);
    expect(await checkFile(path, 'notes.md')).toMatchObject({
      extension: 'md',
      mimeType: 'text/markdown; charset=utf-8',
      sizeBytes: Buffer.byteLength(long),
    });
  });

  it('refuses binary or non-UTF-8 content in a .txt (415)', async () => {
    const nul = await file('nul.txt', Buffer.from([0x68, 0x00, 0x69]));
    const latin1 = await file('latin1.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9])); // "café"
    const cut = await file('cut.txt', Buffer.from('é', 'utf8').subarray(0, 1));
    for (const path of [nul, latin1, cut]) {
      expect(await code(checkFile(path, 'x.txt'))).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
  });

  it('refuses empty files (400) and other extensions (415)', async () => {
    expect(await code(checkFile(await file('empty.txt', ''), 'empty.txt'))).toBe(
      'VALIDATION_FAILED',
    );
    expect(() => kindFromName('slides.pptx')).toThrow(/Only PDF, TXT and MD/);
    expect(() => kindFromName('no-extension')).toThrow(/Only PDF, TXT and MD/);
  });

  it('gives the same hash for the same bytes, whatever the name', async () => {
    const a = await checkFile(await file('one.txt', 'same'), 'one.txt');
    const b = await checkFile(await file('two.txt', 'same'), 'two.txt');
    expect(a.sha256).toBe(b.sha256);
  });
});

describe('names', () => {
  it('strips folders, control characters and quotes', () => {
    expect(displayName('C:\\Users\\asha\\DBMS "final".pdf')).toBe('DBMS final.pdf');
    expect(displayName('../../etc/passwd')).toBe('passwd');
    expect(displayName('a\r\nb.txt')).toBe('ab.txt');
    expect(displayName('\u0000')).toBe('file');
  });

  it('title = filename without the extension', () => {
    expect(titleFromName('DBMS Syllabus 2026.pdf')).toBe('DBMS Syllabus 2026');
    expect(titleFromName('.pdf')).toBe('Untitled');
  });
});
