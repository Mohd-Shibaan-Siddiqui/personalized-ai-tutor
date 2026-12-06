import { academicsHandlers } from './academics';
import { authHandlers } from './auth';
import { documentHandlers } from './documents';
import { profileHandlers } from './profile';
import { syllabusHandlers } from './syllabus';
import { syllabusImportHandlers } from './syllabusImport';

/** Every endpoint the real API serves. Add new modules' handlers here. */
export const handlers = [
  ...authHandlers,
  ...profileHandlers,
  ...academicsHandlers,
  ...syllabusHandlers,
  ...syllabusImportHandlers,
  ...documentHandlers,
];
