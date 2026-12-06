// "Upload your syllabus" on the subject page: uploads the file, starts reading it (a
// background job) and opens the review screen, where nothing is saved until confirmed.
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { errorMessage } from '../../lib/errors';
import { useStartSyllabusImport } from '../academics/api';

const MAX_BYTES = 25 * 1024 * 1024; // the API's limit

export function SyllabusUpload({ subjectId }: { subjectId: string }) {
  const start = useStartSyllabusImport(subjectId);
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!file) return setError('Choose your syllabus file first.');
    if (file.size > MAX_BYTES) return setError('The file is larger than 25 MB.');
    try {
      const job = await start.mutateAsync(file);
      await navigate(`/subjects/${subjectId}/syllabus/review/${job.id}`);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-labelledby={`${id}-heading`}
      className="space-y-2 rounded-md border border-indigo-100 bg-indigo-50/50 p-4"
    >
      <h3 id={`${id}-heading`} className="font-semibold">
        Upload your syllabus
      </h3>
      <p className="text-sm text-slate-600">
        PDF, TXT or Markdown, up to 25 MB. It is read into units and topics, and you review
        everything before anything is saved.
      </p>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-file`} className="sr-only">
          Syllabus file
        </label>
        <input
          id={`${id}-file`}
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-sm"
        />
        <Button type="submit" variant="secondary" loading={start.isPending}>
          Read syllabus
        </Button>
      </div>
    </form>
  );
}
