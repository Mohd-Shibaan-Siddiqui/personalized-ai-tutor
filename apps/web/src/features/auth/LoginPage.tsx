import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router';
import { z } from 'zod';
import { useAuth } from '../../app/auth';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/FormField';
import { showServerErrors } from '../../lib/forms';
import { AuthCard } from './AuthCard';

// Only checks that something was typed; the server decides whether it is correct.
const schema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter your email address')
    .pipe(z.email('Enter a valid email address')),
  password: z.string().min(1, 'Enter your password'),
});

export function LoginPage() {
  const { login } = useAuth();
  const [params] = useSearchParams();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });

  // On success the session starts and the PublicOnly guard redirects (returnTo or home).
  const onSubmit = handleSubmit(async (values) => {
    try {
      await login(values);
    } catch (error) {
      showServerErrors(error, setError, ['email', 'password']);
    }
  });

  const registerLink = params.get('returnTo')
    ? `/register?returnTo=${encodeURIComponent(params.get('returnTo') ?? '')}`
    : '/register';

  return (
    <AuthCard title="Log in">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {errors.root?.server && <Alert>{errors.root.server.message}</Alert>}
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
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" loading={isSubmitting} className="w-full">
          Log in
        </Button>
      </form>
      <p className="text-sm text-slate-600">
        New here?{' '}
        <Link to={registerLink} className="font-medium text-indigo-700 underline">
          Create an account
        </Link>
      </p>
    </AuthCard>
  );
}
