// /api/v1/documents (behind authenticate()). Uploads are multipart/form-data, parsed by
// multer straight to a temporary file on disk (never into memory), with hard limits.
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import type { FileStorage } from '../../integrations/storage/localStorage.js';
import { AppError } from '../../lib/errors.js';
import { currentUserId } from '../../middleware/authenticate.js';
import { parseInput, pathId } from '../../middleware/validate.js';
import { toDocumentDto } from './documents.dto.js';
import { MAX_UPLOAD_BYTES, uploadFields } from './documents.schemas.js';
import type { DocumentService } from './documents.service.js';

/** multer's own error codes → our error codes (api-documentation § 4.2). */
function receiveOneFile(storage: FileStorage): RequestHandler {
  const upload = multer({
    dest: storage.incomingDir, // random names; multer creates the folder
    defParamCharset: 'utf8', // filenames like "डेटाबेस.pdf" (busboy assumes latin1)
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5, fieldSize: 1000, parts: 6 },
  }).single('file');

  return (req, res, next) => {
    upload(req, res, (error: unknown) => {
      if (!error) return next();
      if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
          return next(new AppError('PAYLOAD_TOO_LARGE', 'The file is larger than 25 MB.'));
        }
        return next(
          new AppError('VALIDATION_FAILED', 'Upload one file in the field "file".', {
            details: [{ path: error.field ?? 'file', message: error.message }],
          }),
        );
      }
      next(error);
    });
  };
}

/** `inline; filename="…"` with an ASCII fallback and the exact UTF-8 name (RFC 6266). */
function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  // encodeURIComponent leaves ' ( ) * as they are; RFC 5987 needs them encoded too.
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

type Deps = {
  documents: DocumentService;
  storage: FileStorage;
  uploadLimiter: RequestHandler;
};

export function documentRouter({ documents, storage, uploadLimiter }: Deps): Router {
  const router = Router();

  // The rate limit runs before multer, so refused requests never write to disk.
  router.post('/documents', uploadLimiter, receiveOneFile(storage), async (req, res) => {
    const file = req.file;
    try {
      if (!file) {
        throw new AppError('VALIDATION_FAILED', 'Attach a file to upload.', {
          details: [{ path: 'file', message: 'Attach a PDF, TXT or MD file' }],
        });
      }
      const fields = parseInput(uploadFields, req.body ?? {}, 'Upload fields are invalid.');
      const doc = await documents.upload(currentUserId(req), {
        tempPath: file.path,
        originalName: file.originalname,
        fields,
      });
      // Phase 2: stored, no processing job yet (Phase 3 answers 202 with an ingest job).
      res.status(201).json({ document: toDocumentDto(doc), jobId: null });
    } finally {
      // After a successful upload the file was already moved; this is then a no-op.
      if (file) await storage.discardIncoming(file.path);
    }
  });

  router.get('/documents/:id', async (req, res) => {
    res.json(toDocumentDto(await documents.get(currentUserId(req), pathId(req))));
  });

  router.get('/documents/:id/file', async (req, res) => {
    const doc = await documents.get(currentUserId(req), pathId(req));
    const stream = storage.open(doc.storageKey);
    try {
      await once(stream, 'open');
    } catch (cause) {
      req.log.error({ err: cause, documentId: doc.id }, 'stored file is missing');
      throw new AppError('INTERNAL', 'The stored file could not be read.', { cause });
    }
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Length', String(doc.sizeBytes));
    res.setHeader('Content-Disposition', contentDisposition(doc.originalFilename));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Opened directly in the browser, a file can't run scripts or reach our origin.
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Cache-Control', 'private, no-store');
    await pipeline(stream, res);
  });

  router.delete('/documents/:id', async (req, res) => {
    await documents.remove(currentUserId(req), pathId(req));
    res.status(204).end();
  });

  return router;
}
