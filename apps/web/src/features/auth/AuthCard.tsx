import type { ReactNode } from 'react';
import { Card } from '../../components/ui/Card';

/** The centered card frame shared by the login and register pages. */
export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <p className="text-center text-2xl font-semibold text-indigo-700">AI Tutor</p>
        <Card className="space-y-6">
          <h1 className="text-xl font-semibold">{title}</h1>
          {children}
        </Card>
      </div>
    </main>
  );
}
