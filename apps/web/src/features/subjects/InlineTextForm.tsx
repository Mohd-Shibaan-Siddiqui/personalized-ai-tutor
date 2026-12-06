// A one-field form for names: "Add topic", "Rename". Enter saves, Escape cancels.
import { useState } from 'react';
import { Button } from '../../components/ui/Button';

type Props = {
  label: string;
  initial?: string;
  submitLabel: string;
  onSubmit: (value: string) => Promise<boolean>;
  onCancel?: () => void;
  autoFocus?: boolean;
};

export function InlineTextForm({
  label,
  initial = '',
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus,
}: Props) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      noValidate
      className="flex flex-wrap items-start gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!value.trim()) {
          setError('Enter a name');
          return;
        }
        setBusy(true);
        setError(null);
        const ok = await onSubmit(value.trim());
        setBusy(false);
        if (ok && !onCancel) setValue(''); // an "add" form stays open for the next one
      }}
    >
      <div className="min-w-48 flex-1">
        <input
          aria-label={label}
          value={value}
          autoFocus={autoFocus}
          maxLength={200}
          aria-invalid={error ? true : undefined}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && onCancel) onCancel();
          }}
          className="block w-full rounded-md border border-slate-300 px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-indigo-600"
        />
        {error && <p className="text-xs text-red-700">{error}</p>}
      </div>
      <Button type="submit" variant="secondary" className="px-3 py-1 text-xs" loading={busy}>
        {submitLabel}
      </Button>
      {onCancel && (
        <Button variant="ghost" className="px-3 py-1 text-xs" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </form>
  );
}
