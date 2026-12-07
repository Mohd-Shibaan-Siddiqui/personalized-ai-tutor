// Documents (api-documentation § 7.4). Phase 2 accepts SYLLABUS uploads only (PDF, TXT,
// MD); Phase 3 opens the other types and starts an ingestion job per upload.
import { z } from 'zod';
import { DocumentStatus, DocumentType, ExtractionMethod } from '../../generated/prisma/enums.js';
import { optionalText } from '../../lib/schemaHelpers.js';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export const documentType = z.enum(DocumentType).meta({ id: 'DocumentType' });
export const documentStatus = z.enum(DocumentStatus).meta({ id: 'DocumentStatus' });
export const extractionMethod = z.enum(ExtractionMethod).meta({ id: 'ExtractionMethod' });

/** The text fields of the multipart upload (the file itself is checked separately). */
export const uploadFields = z.strictObject({
  docType: z.enum(['SYLLABUS'], {
    error: 'Only syllabus uploads are possible for now (docType SYLLABUS)',
  }),
  subjectId: z.uuid({ error: 'Choose the subject this syllabus belongs to' }),
  title: optionalText(200).optional(),
});
export type UploadFields = z.infer<typeof uploadFields>;

/** The same fields plus the file, for the OpenAPI document (multipart/form-data). */
export const uploadRequest = uploadFields
  .extend({
    file: z.string().meta({
      format: 'binary',
      description: 'PDF, TXT or MD, at most 25 MB. The type is checked from the content.',
    }),
  })
  .meta({ id: 'UploadDocumentRequest' });

export const documentResponse = z
  .strictObject({
    id: z.uuid(),
    title: z.string(),
    docType: documentType,
    courseId: z.uuid().nullable(),
    subjectId: z.uuid().nullable(),
    originalFilename: z.string().meta({ description: 'For display only' }),
    mimeType: z.string().meta({ description: 'Verified from the content, not the upload' }),
    sizeBytes: z.number().int(),
    status: documentStatus,
    pageCount: z.number().int().nullable(),
    // A union, not .nullable(): that would make the shared ExtractionMethod schema nullable.
    extractionMethod: z.union([extractionMethod, z.null()]),
    errorMessage: z.string().nullable(),
    processedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Document' });
export type DocumentResponse = z.infer<typeof documentResponse>;

export const uploadResponse = z
  .strictObject({
    document: documentResponse,
    jobId: z.uuid().nullable().meta({
      description: 'Phase 2: always null (no ingestion yet). Phase 3: the ingestion job.',
    }),
  })
  .meta({ id: 'DocumentUploadResponse' });
