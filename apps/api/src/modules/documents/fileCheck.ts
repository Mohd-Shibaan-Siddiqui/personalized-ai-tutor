// What an uploaded file really is (phase-2-plan P2-3): decided from its CONTENT, never
// from the browser's Content-Type, which the client controls. The filename's extension
// says what the student meant to upload; the content must agree with it.
//   .pdf        → must start with "%PDF-" (the PDF header, "magic bytes")
//   .txt / .md  → must be valid UTF-8 text with no NUL bytes (binary files have them)
// One pass over the file also gives its size and SHA-256 (used to find duplicates).
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { AppError } from '../../lib/errors.js';

export type FileKind = { extension: 'pdf' | 'txt' | 'md'; mimeType: string };

const KINDS: Record<string, FileKind> = {
  pdf: { extension: 'pdf', mimeType: 'application/pdf' },
  txt: { extension: 'txt', mimeType: 'text/plain; charset=utf-8' },
  md: { extension: 'md', mimeType: 'text/markdown; charset=utf-8' },
  markdown: { extension: 'md', mimeType: 'text/markdown; charset=utf-8' },
};

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');

export type CheckedFile = FileKind & { sizeBytes: number; sha256: string };

const unsupported = (message: string) => new AppError('UNSUPPORTED_MEDIA_TYPE', message);

/** The kind the filename asks for, or a 415 for anything but PDF, TXT and MD. */
export function kindFromName(filename: string): FileKind {
  const match = /\.([a-z0-9]+)$/i.exec(filename);
  const kind = match ? KINDS[match[1]!.toLowerCase()] : undefined;
  if (!kind) throw unsupported('Only PDF, TXT and MD files can be uploaded.');
  return kind;
}

/** Reads the file once: size, SHA-256, and whether the content matches the extension. */
export async function checkFile(path: string, filename: string): Promise<CheckedFile> {
  const kind = kindFromName(filename);
  const hash = createHash('sha256');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let sizeBytes = 0;
  let head = Buffer.alloc(0);
  let textOk = kind.extension !== 'pdf';

  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    hash.update(chunk);
    sizeBytes += chunk.length;
    if (head.length < PDF_MAGIC.length) head = Buffer.concat([head, chunk]).subarray(0, 8);
    if (textOk) {
      try {
        decoder.decode(chunk, { stream: true }); // stream: a character may span two chunks
        if (chunk.includes(0)) textOk = false;
      } catch {
        textOk = false;
      }
    }
  }
  if (textOk) {
    try {
      decoder.decode(); // flush: fails if the file ends in the middle of a character
    } catch {
      textOk = false;
    }
  }

  if (sizeBytes === 0) {
    throw new AppError('VALIDATION_FAILED', 'The file is empty.', {
      details: [{ path: 'file', message: 'The file is empty' }],
    });
  }
  if (kind.extension === 'pdf' && !head.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    throw unsupported('This file is not a PDF, although its name ends in .pdf.');
  }
  if (kind.extension !== 'pdf' && !textOk) {
    throw unsupported(
      'This file is not plain UTF-8 text. Upload text and Markdown files as UTF-8.',
    );
  }
  return { ...kind, sizeBytes, sha256: hash.digest('hex') };
}

/**
 * The original filename, made safe to show and to put in a Content-Disposition header:
 * no folders (some browsers send "C:\\...\\notes.pdf"), no control characters or quotes,
 * at most 255 characters. It is never used as a path.
 */
export function displayName(original: string): string {
  const base = original.split(/[\\/]/).pop() ?? '';
  const clean = base
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .trim()
    .slice(0, 255);
  return clean || 'file';
}

/** Default title: the filename without its extension. */
export function titleFromName(name: string): string {
  return (
    name
      .replace(/\.[a-z0-9]+$/i, '')
      .trim()
      .slice(0, 200) || 'Untitled'
  );
}
