// Document → API shape, field by field. storage_key and sha256 are internal and never
// leave the server; size_bytes is a BigInt in Prisma and a number in JSON.
import type { Document } from '../../generated/prisma/client.js';
import type { DocumentResponse } from './documents.schemas.js';

export function toDocumentDto(doc: Document): DocumentResponse {
  return {
    id: doc.id,
    title: doc.title,
    docType: doc.docType,
    courseId: doc.courseId,
    subjectId: doc.subjectId,
    originalFilename: doc.originalFilename,
    mimeType: doc.mimeType,
    sizeBytes: Number(doc.sizeBytes), // ≤ 25 MB: far below Number's safe range
    status: doc.status,
    pageCount: doc.pageCount,
    extractionMethod: doc.extractionMethod,
    errorMessage: doc.errorMessage,
    processedAt: doc.processedAt?.toISOString() ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}
