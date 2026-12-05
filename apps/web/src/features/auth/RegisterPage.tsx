import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { useAuth } from '../../app/auth';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/FormField';
import { ApiError } from '../../lib/errors';
import { showServerErrors } from '../../lib/forms';
import { AuthCard } from './AuthCard';

// Mirrors the server's rules (apps/api auth.schemas.ts) for instant feedback. The
// server still checks everything; its answer wins if the two ever disagree.
const schema = z.object({
  fullName: z.string().trim().min(1, 'Enter your name').max(120, 'Name is too long'),
  email: z
    .string()
    .trim()
    .min(1, 'Enter your email address')
    .max(254, 'Email is too long')
    .pipe(z.email('Enter a valid email address')),
  password: z.string().min(10, 'Use at least 10 characters').max(64, 'Use at most 64 characters'),
});

const FIELDS = ['fullName', 'email', 'password'] as const;

export function RegisterPage() {
  const { register: createAccount } = useAuth();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { fullName: '', email: '', password: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await createAccount(values);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'EMAIL_TAKEN') {
        setError('email', { type: 'server', message: error.message }, { shouldFocus: true });
        return;
      }
      showServerErrors(error, setError, FIELDS);
    }
  });

  return (
    <AuthCard title="Create your account">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {errors.root?.server && <Alert>{errors.root.server.message}</Alert>}
        <TextField
          id="fullName"
          label="Full name"
          autoComplete="name"
          error={errors.fullName?.message}
          {...register('fullName')}
        />
        <TextField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <TextField
          id="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="10 to 64 characters. A short sentence is easy to remember."
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" loading={isSubmitting} className="w-full">
          Create account
        </Button>
      </form>
      <p className="text-sm text-slate-600">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-indigo-700 underline">
          Log in
        </Link>
      </p>
    </AuthCard>
  );
}
