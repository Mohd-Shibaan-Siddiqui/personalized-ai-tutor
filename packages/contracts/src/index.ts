// Typed contracts for the public API, generated from apps/api's Zod schemas.
// Use with openapi-fetch in the web app:
//   import createClient from 'openapi-fetch';
//   import type { paths } from '@ai-tutor/contracts';
//   const api = createClient<paths>({ baseUrl: '/' });
//   const { data, error } = await api.GET('/api/v1/profile');   // fully typed
// Don't edit src/generated/: run `npm run contracts:generate` in the repo root.
import type { components } from './generated/api.js';

export type { components, operations, paths } from './generated/api.js';

type Schemas = components['schemas'];

export type User = Schemas['User'];
export type UserRole = Schemas['UserRole'];
export type AuthSession = Schemas['AuthSession'];
export type AccessToken = Schemas['AccessToken'];
export type CurrentUser = Schemas['CurrentUser'];
export type Profile = Schemas['Profile'];
export type UpdateProfileRequest = Schemas['UpdateProfileRequest'];
export type ExplanationLevel = Schemas['ExplanationLevel'];
export type RegisterRequest = Schemas['RegisterRequest'];
export type LoginRequest = Schemas['LoginRequest'];
export type ErrorBody = Schemas['ErrorBody'];
export type ErrorCode = Schemas['ErrorCode'];
export type Health = Schemas['Health'];
// Academic structure (Phase 2)
export type Course = Schemas['Course'];
export type CourseList = Schemas['CourseList'];
export type CreateCourseRequest = Schemas['CreateCourseRequest'];
export type UpdateCourseRequest = Schemas['UpdateCourseRequest'];
export type Subject = Schemas['Subject'];
export type SubjectList = Schemas['SubjectList'];
export type CreateSubjectRequest = Schemas['CreateSubjectRequest'];
export type UpdateSubjectRequest = Schemas['UpdateSubjectRequest'];
export type Exam = Schemas['Exam'];
export type ExamList = Schemas['ExamList'];
export type ExamType = Schemas['ExamType'];
export type CreateExamRequest = Schemas['CreateExamRequest'];
export type UpdateExamRequest = Schemas['UpdateExamRequest'];
export type Syllabus = Schemas['Syllabus'];
export type SyllabusUnit = Schemas['SyllabusUnit'];
export type TopicNode = Schemas['TopicNode'];
export type Unit = Schemas['Unit'];
export type CreateUnitRequest = Schemas['CreateUnitRequest'];
export type UpdateUnitRequest = Schemas['UpdateUnitRequest'];
export type Topic = Schemas['Topic'];
export type TopicList = Schemas['TopicList'];
export type TopicSource = Schemas['TopicSource'];
export type CreateTopicRequest = Schemas['CreateTopicRequest'];
export type UpdateTopicRequest = Schemas['UpdateTopicRequest'];
export type ReorderTopicsRequest = Schemas['ReorderTopicsRequest'];
export type Prerequisite = Schemas['Prerequisite'];
export type PrereqStrength = Schemas['PrereqStrength'];
export type PrereqSource = Schemas['PrereqSource'];
export type AddPrerequisiteRequest = Schemas['AddPrerequisiteRequest'];
export type UpdatePrerequisiteRequest = Schemas['UpdatePrerequisiteRequest'];
export type PrerequisiteGraph = Schemas['PrerequisiteGraph'];
export type PrerequisiteGraphNode = Schemas['PrerequisiteGraphNode'];
export type DocumentType = Schemas['DocumentType'];
export type DocumentStatus = Schemas['DocumentStatus'];
export type ExtractionMethod = Schemas['ExtractionMethod'];
export type DocumentRecord = Schemas['Document']; // "Document" would shadow the DOM type
export type UploadDocumentRequest = Schemas['UploadDocumentRequest'];
export type DocumentUploadResponse = Schemas['DocumentUploadResponse'];
export type JobType = Schemas['JobType'];
export type JobStatus = Schemas['JobStatus'];
export type Job = Schemas['Job'];
// Syllabus import (Phase 2 step 7)
export type ExtractSyllabusRequest = Schemas['ExtractSyllabusRequest'];
export type SyllabusDraft = Schemas['SyllabusDraft'];
export type DraftTopic = Schemas['DraftTopic'];
export type DraftWarning = Schemas['DraftWarning'];
export type DraftWarningCode = Schemas['DraftWarningCode'];
export type ConfirmSyllabusRequest = Schemas['ConfirmSyllabusRequest'];
export type ConfirmTopic = Schemas['ConfirmTopic'];
export type ConfirmSyllabusResponse = Schemas['ConfirmSyllabusResponse'];

// ── Internal AI service (Python, services/ai): used by apps/api only ─────────────────
export type {
  components as AiComponents,
  operations as AiOperations,
  paths as AiPaths,
} from './generated/ai.js';
import type { components as AiComponents } from './generated/ai.js';

export type AiHealth = AiComponents['schemas']['Health'];
export type AiErrorBody = AiComponents['schemas']['ErrorBody'];
