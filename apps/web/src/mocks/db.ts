// The mock API's data. In the browser it is kept in localStorage, so registered users
// and the "logged in" state survive a reload in mock mode (like the real refresh
// cookie). Mock only: passwords are stored in plain text here. Never do this for real.
import type {
  Course,
  DocumentRecord,
  Exam,
  Job,
  Prerequisite,
  Profile,
  Subject,
  Topic,
  Unit,
} from '@ai-tutor/contracts';

export type MockUser = {
  id: string;
  email: string;
  password: string;
  role: 'STUDENT' | 'ADMIN';
  profile: Profile;
};

/** Rows of the academic structure carry their owner, like the real tables. */
export type Owned<T> = T & { userId: string };
export type MockUnit = Owned<Unit>;
/** normalizedTitle is kept like the real column, for the duplicate-sibling rule. */
export type MockTopic = Owned<Topic> & { normalizedTitle: string };
/** fingerprint stands in for the real sha256 column (duplicate uploads). */
export type MockDocument = Owned<DocumentRecord> & { fingerprint: string };
export type MockJob = Owned<Job> & {
  documentId: string | null;
  /** Syllabus extraction: the subject (in the real payload), when the draft was saved,
   * and a failure the mock should simulate. */
  subjectId?: string | null;
  finalizedAt?: string | null;
  failMessage?: string | null;
};

type MockState = {
  users: MockUser[];
  sessionUserId: string | null;
  tokenCounter: number;
  courses: Owned<Course>[];
  subjects: Owned<Subject>[];
  units: MockUnit[];
  exams: Owned<Exam>[];
  topics: MockTopic[];
  prerequisites: Owned<Prerequisite>[];
  documents: MockDocument[];
  jobs: MockJob[];
};

const STORAGE_KEY = 'ai-tutor-mock-api';

export const DEMO_STUDENT = { email: 'demo@student.local', password: 'demo-student-2026' };

export function newProfile(fullName: string): Profile {
  return {
    fullName,
    institution: null,
    degreeProgram: null,
    timezone: 'Asia/Kolkata',
    explanationLanguage: 'en',
    defaultExplanationLevel: 'BEGINNER',
    preferredSessionMinutes: 45,
    breakMinutes: 10,
    maxDailyStudyMinutes: 240,
    onboardingCompletedAt: null,
  };
}

const DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';
const DEMO_COURSE_ID = '00000000-0000-4000-8000-000000000101';
const SEEDED_AT = '2026-12-06T00:00:00.000Z';

function initialState(): MockState {
  return {
    users: [
      {
        id: DEMO_USER_ID,
        email: DEMO_STUDENT.email,
        password: DEMO_STUDENT.password,
        role: 'STUDENT',
        // Same as the real seed (apps/api/prisma/seed.ts): onboarding not finished.
        profile: {
          ...newProfile('Demo Student'),
          institution: 'Demo Institute of Technology',
          degreeProgram: 'B.Tech CSE',
        },
      },
    ],
    sessionUserId: null,
    tokenCounter: 0,
    // Same as the real seed (seedDemoCourse): one active course with the two
    // golden-path subjects.
    courses: [
      {
        id: DEMO_COURSE_ID,
        userId: DEMO_USER_ID,
        name: 'B.Tech CSE, Semester 5',
        semesterNumber: 5,
        academicYear: '2026-27',
        startsOn: null,
        endsOn: null,
        isActive: true,
        createdAt: SEEDED_AT,
      },
    ],
    subjects: [
      {
        id: '00000000-0000-4000-8000-000000000201',
        userId: DEMO_USER_ID,
        courseId: DEMO_COURSE_ID,
        name: 'Database Management Systems',
        code: 'CS501',
        selfRatedFamiliarity: 1,
        color: '#4F46E5',
        createdAt: SEEDED_AT,
      },
      {
        id: '00000000-0000-4000-8000-000000000202',
        userId: DEMO_USER_ID,
        courseId: DEMO_COURSE_ID,
        name: 'Computer Networks',
        code: 'CS502',
        selfRatedFamiliarity: 0,
        color: '#0891B2',
        createdAt: SEEDED_AT,
      },
    ],
    units: [],
    exams: [],
    topics: [],
    prerequisites: [],
    documents: [],
    jobs: [],
  };
}

function load(): MockState {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    // Spread over the defaults: state saved by an older version lacks the newer lists.
    if (saved) return { ...initialState(), ...(JSON.parse(saved) as Partial<MockState>) };
  } catch {
    // corrupted or unavailable storage: start fresh
  }
  return initialState();
}

let state = load();

/** Uploaded file contents, by document ID. In memory only (files can be 25 MB, too big
 * for localStorage), so after a reload in mock mode a download finds no bytes. */
export const fileBytes = new Map<string, Uint8Array>();

export const db = {
  get state(): MockState {
    return state;
  },
  /** Change the state and persist it. */
  update(change: (draft: MockState) => void): void {
    change(state);
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
  },
  findByEmail: (email: string) => state.users.find((u) => u.email === email.trim().toLowerCase()),
  findById: (id: string) => state.users.find((u) => u.id === id),
};

/** Back to the seeded demo data (tests call this between cases). */
export function resetMockDb(): void {
  globalThis.localStorage?.removeItem(STORAGE_KEY);
  state = initialState();
  fileBytes.clear();
}
