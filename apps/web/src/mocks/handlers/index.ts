import { academicsHandlers } from './academics';
import { authHandlers } from './auth';
import { profileHandlers } from './profile';
import { syllabusHandlers } from './syllabus';

/** Every endpoint the real API serves. Add new modules' handlers here. */
export const handlers = [
  ...authHandlers,
  ...profileHandlers,
  ...academicsHandlers,
  ...syllabusHandlers,
];
