// The mock API's data. In the browser it is kept in localStorage, so registered users
// and the "logged in" state survive a reload in mock mode (like the real refresh
// cookie). Mock only: passwords are stored in plain text here. Never do this for real.
import type { Profile } from '@ai-tutor/contracts';

export type MockUser = {
  id: string;
  email: string;
  password: string;
  role: 'STUDENT' | 'ADMIN';
  profile: Profile;
};

type MockState = { users: MockUser[]; sessionUserId: string | null; tokenCounter: number };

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

function initialState(): MockState {
  return {
    users: [
      {
        id: '00000000-0000-4000-8000-000000000001',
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
  };
}

function load(): MockState {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved) return JSON.parse(saved) as MockState;
  } catch {
    // corrupted or unavailable storage: start fresh
  }
  return initialState();
}

let state = load();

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
}
