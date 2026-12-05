// Placeholder dashboard: welcome, setup progress and the four modules (roadmap § 4).
import { Link } from 'react-router';
import { useCurrentUser } from '../../app/auth';
import { Card } from '../../components/ui/Card';

const MODULES = [
  {
    name: 'Learn From Scratch',
    description: 'Step-by-step lessons that adapt to what you already know, with diagrams.',
    comingIn: 'Phase 4',
  },
  {
    name: 'Study & Practice',
    description: 'Ask doubts about your notes with citations, take quizzes, get feedback.',
    comingIn: 'Phase 5',
  },
  {
    name: 'Exam Intelligence',
    description: 'Find patterns in previous-year papers and practise likely question types.',
    comingIn: 'Phase 7',
  },
  {
    name: 'Study Planner',
    description: 'A study schedule that fits your exams and repairs itself when plans change.',
    comingIn: 'Phase 9',
  },
] as const;

export function HomePage() {
  const me = useCurrentUser();
  const firstName = me.data?.profile?.fullName.split(' ')[0];

  return (
    <div className="max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Welcome{firstName ? `, ${firstName}` : ''}</h1>
        <p className="text-slate-600">Your study space is ready. More arrives with each update.</p>
      </div>

      <Card className="space-y-3">
        <h2 className="text-lg font-semibold">Setup progress</h2>
        <ul className="space-y-1 text-sm">
          <li>✓ Profile and study preferences</li>
          <li className="text-slate-500">○ Courses, subjects and syllabus (coming in Phase 2)</li>
          <li className="text-slate-500">○ Upload your notes (coming in Phase 3)</li>
        </ul>
        <Link to="/settings" className="inline-block text-sm text-indigo-700 underline">
          Edit your profile and preferences
        </Link>
      </Card>

      <section aria-labelledby="modules-heading" className="space-y-3">
        <h2 id="modules-heading" className="text-lg font-semibold">
          Modules
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2">
          {MODULES.map((module) => (
            <li key={module.name}>
              <Card className="h-full space-y-2">
                <h3 className="font-semibold">{module.name}</h3>
                <p className="text-sm text-slate-600">{module.description}</p>
                <p className="text-xs font-medium text-slate-500">Coming in {module.comingIn}</p>
              </Card>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
