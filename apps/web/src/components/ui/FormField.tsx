// A labelled form control with optional hint and error text, wired for screen readers:
// the label points at the control, and the control points at its hint/error via
// aria-describedby and marks itself aria-invalid when there is an error.
import type { ComponentProps, ReactNode } from 'react';

type FieldProps = { id: string; label: string; error?: string; hint?: string };

const CONTROL =
  'block w-full rounded-md border bg-white px-3 py-2 text-sm shadow-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-600';

function describedBy({ id, error, hint }: FieldProps) {
  const ids = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return {
    id,
    'aria-invalid': error ? (true as const) : undefined,
    'aria-describedby': ids || undefined,
    className: `${CONTROL} ${error ? 'border-red-500' : 'border-slate-300'}`,
  };
}

function Frame({ id, label, error, hint, children }: FieldProps & { children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-800">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-slate-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextField({
  id,
  label,
  error,
  hint,
  ...input
}: FieldProps & ComponentProps<'input'>) {
  return (
    <Frame id={id} label={label} error={error} hint={hint}>
      <input {...input} {...describedBy({ id, label, error, hint })} />
    </Frame>
  );
}

export function SelectField({
  id,
  label,
  error,
  hint,
  children,
  ...select
}: FieldProps & ComponentProps<'select'>) {
  return (
    <Frame id={id} label={label} error={error} hint={hint}>
      <select {...select} {...describedBy({ id, label, error, hint })}>
        {children}
      </select>
    </Frame>
  );
}

export function TextAreaField({
  id,
  label,
  error,
  hint,
  ...textarea
}: FieldProps & ComponentProps<'textarea'>) {
  return (
    <Frame id={id} label={label} error={error} hint={hint}>
      <textarea {...textarea} {...describedBy({ id, label, error, hint })} />
    </Frame>
  );
}
