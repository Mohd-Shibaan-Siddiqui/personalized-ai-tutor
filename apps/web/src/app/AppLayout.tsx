// The logged-in app shell: sidebar navigation + header. Module pages arrive in later
// phases; until then their links are shown disabled with the phase they come in.
import { NavLink, Outlet } from 'react-router';
import { Button } from '../components/ui/Button';
import { useAuth, useCurrentUser } from './auth';

type NavItem = { label: string; to?: string; comingIn?: string };

export const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', to: '/' },
  { label: 'Subjects', to: '/subjects' },
  { label: 'Documents', comingIn: 'Phase 3' },
  { label: 'Learn', comingIn: 'Phase 4' },
  { label: 'Practice', comingIn: 'Phase 5' },
  { label: 'Exam Intelligence', comingIn: 'Phase 7' },
  { label: 'Planner', comingIn: 'Phase 9' },
  { label: 'Settings', to: '/settings' },
];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 ${
    isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700 hover:bg-slate-100'
  }`;

export function AppLayout() {
  const { logout } = useAuth();
  const me = useCurrentUser();
  const name = me.data?.profile?.fullName ?? me.data?.user.email;

  return (
    <div className="flex min-h-screen">
      <aside className="w-60 shrink-0 border-r border-slate-200 bg-white p-4">
        <p className="mb-6 px-3 text-lg font-semibold text-indigo-700">AI Tutor</p>
        <nav aria-label="Main">
          <ul className="space-y-1">
            {NAV_ITEMS.map((item) => (
              <li key={item.label}>
                {item.to ? (
                  <NavLink to={item.to} end={item.to === '/'} className={linkClass}>
                    {item.label}
                  </NavLink>
                ) : (
                  <span
                    aria-disabled="true"
                    className="flex cursor-not-allowed items-center justify-between rounded-md px-3 py-2 text-sm text-slate-400"
                  >
                    {item.label}
                    <span className="text-xs">{item.comingIn}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <div className="flex flex-1 flex-col">
        <header className="flex items-center justify-end gap-4 border-b border-slate-200 bg-white px-6 py-3">
          {name && <span className="text-sm text-slate-600">{name}</span>}
          <Button variant="secondary" onClick={() => void logout()}>
            Log out
          </Button>
        </header>
        <main className="flex-1 p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
