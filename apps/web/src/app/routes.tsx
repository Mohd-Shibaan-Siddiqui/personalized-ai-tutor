import type { RouteObject } from 'react-router';
import { Link } from 'react-router';
import { LoginPage } from '../features/auth/LoginPage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { HomePage } from '../features/home/HomePage';
import { OnboardingPage } from '../features/onboarding/OnboardingWizard';
import { SettingsPage } from '../features/settings/SettingsPage';
import { SubjectPage } from '../features/subjects/SubjectPage';
import { SubjectsPage } from '../features/subjects/SubjectsPage';
import { SyllabusReviewPage } from '../features/subjects/SyllabusReviewPage';
import { AppLayout } from './AppLayout';
import { PublicOnly, RequireAuth, RequireOnboarding } from './guards';

function NotFoundPage() {
  return (
    <div className="mx-auto mt-24 max-w-md space-y-4 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <Link to="/" className="text-indigo-700 underline">
        Go to the dashboard
      </Link>
    </div>
  );
}

export const routes: RouteObject[] = [
  {
    element: <PublicOnly />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      { path: '/onboarding', element: <OnboardingPage /> },
      {
        element: <RequireOnboarding />,
        children: [
          {
            element: <AppLayout />,
            children: [
              { path: '/', element: <HomePage /> },
              { path: '/subjects', element: <SubjectsPage /> },
              { path: '/subjects/:subjectId', element: <SubjectPage /> },
              {
                path: '/subjects/:subjectId/syllabus/review/:jobId',
                element: <SyllabusReviewPage />,
              },
              { path: '/settings', element: <SettingsPage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
];
