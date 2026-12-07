import type { Metadata } from 'next';
import { LoginForm } from './login-form';
import { checkRequiredEnv } from '@/lib/config/env';
import { Alert } from '@/components/ui/alert';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  const { ok, missing } = checkRequiredEnv();

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-sm text-muted-foreground">Use your staff account to access the operations console.</p>
      </div>
      {!ok ? (
        <Alert variant="warning" title="Configuration incomplete">
          Missing environment variable(s): {missing.join(', ')}. See <code>docs/DEPLOYMENT_HOSTINGER.md</code>.
        </Alert>
      ) : null}
      <LoginForm />
    </div>
  );
}
