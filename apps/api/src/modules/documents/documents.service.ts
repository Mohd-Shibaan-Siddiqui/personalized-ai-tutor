// Uploading, reading and deleting documents. The order of an upload matters:
//   1. the subject must be the student's (404 otherwise)
//   2. the content is checked (type, size, SHA-256): nothing is stored before this
//   3. the same bytes uploaded before → 409 DUPLICATE_DOCUMENT with the existing ID
//   4. the file is moved into place, then the row is inserted; if the insert fails,
//      the file is deleted again, so no orphan file stays behind.
// Two identical uploads at the same moment both pass step 3; the unique index
// (user_id, sha256) then lets only one insert win, and the other gets the same 409.
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { FileStorage } from '../../integrations/storage/localStorage.js';
import { AppError } from '../../lib/errors.js';
import { isUniqueViolation } from '../../lib/prismaErrors.js';
import type { SubjectService } from '../subjects/subjects.service.js';
import { checkFile, displayName, titleFromName } from './fileCheck.js';
import type { UploadFields } from './documents.schemas.js';

type Deps = { prisma: PrismaClient; storage: FileStorage; subjects: SubjectService };

export type UploadInput = { tempPath: string; originalName: string; fields: UploadFields };

const notFound = () => new AppError('NOT_FOUND', 'Document not found.');
const duplicate = (existingDocumentId: string) =>
  new AppError('DUPLICATE_DOCUMENT', 'You have already uploaded this file.', {
    details: { existingDocumentId },
  });

export function createDocumentService({ prisma, storage, subjects }: Deps) {
  async function upload(userId: string, { tempPath, originalName, fields }: UploadInput) {
    const subject = await subjects.get(userId, fields.subjectId);
    const name = displayName(originalName);
    const file = await checkFile(tempPath, name);

    const findSame = () =>
      prisma.document.findUnique({
        where: { userId_sha256: { userId, sha256: file.sha256 } },
        select: { id: true },
      });
    const existing = await findSame();
    if (existing) throw duplicate(existing.id);

    const storageKey = await storage.store(tempPath, userId, file.extension);
    try {
      return await prisma.document.create({
        data: {
          userId,
          courseId: subject.courseId,
          subjectId: subject.id,
          docType: fields.docType,
          title: fields.title ?? titleFromName(name),
          originalFilename: name,
          storageKey,
          mimeType: file.mimeType,
          sizeBytes: BigInt(file.sizeBytes),
          sha256: file.sha256,
        },
      });
    } catch (error) {
      await storage.remove(storageKey);
      if (isUniqueViolation(error)) {
        const winner = await findSame();
        if (winner) throw duplicate(winner.id);
      }
      throw error;
    }
  }

  async function get(userId: string, id: string) {
    const doc = await prisma.document.findFirst({ where: { id, userId } });
    if (!doc) throw notFound();
    return doc;
  }

  /** Deletes the row (its jobs go with it: ON DELETE CASCADE), then the file. */
  async function remove(userId: string, id: string) {
    const doc = await get(userId, id);
    const { count } = await prisma.document.deleteMany({ where: { id, userId } });
    if (count === 0) throw notFound(); // deleted by another request meanwhile
    await storage.remove(doc.storageKey);
  }

  return { upload, get, remove };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
