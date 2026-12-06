// A destructive action that asks first, inline (no browser confirm() pop-up, which
// screen readers and tests handle badly). Focus moves to the confirm button.
import { useState, type ReactNode } from 'react';
import { Button } from './Button';

type Props = {
  /** Text of the first button, e.g. "Delete". */
  children: ReactNode;
  /** Accessible name of the first button when its text alone is ambiguous. */
  label?: string;
  question: string;
  confirmLabel?: string;
  onConfirm: () => void | Promise<unknown>;
  small?: boolean;
};

export function ConfirmButton({
  children,
  label,
  question,
  confirmLabel = 'Delete',
  onConfirm,
  small,
}: Props) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const size = small ? 'px-2 py-1 text-xs' : '';

  if (!asking) {
    return (
      <Button variant="ghost" className={size} aria-label={label} onClick={() => setAsking(true)}>
        {children}
      </Button>
    );
  }
  return (
    <span role="group" aria-label={question} className="inline-flex items-center gap-2 text-sm">
      <span className="text-slate-700">{question}</span>
      <Button
        className={`bg-red-600 hover:bg-red-700 ${size}`}
        autoFocus
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        {confirmLabel}
      </Button>
      <Button variant="secondary" className={size} onClick={() => setAsking(false)}>
        Cancel
      </Button>
    </span>
  );
}
