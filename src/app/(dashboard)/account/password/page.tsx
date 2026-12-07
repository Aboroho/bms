import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert } from '@/components/ui/alert';
import { ChangePasswordForm } from './change-password-form';
import { requireAuth } from '@/lib/auth/context';

export const metadata: Metadata = { title: 'Change password' };
export const dynamic = 'force-dynamic';

export default async function ChangePasswordPage() {
  const session = await requireAuth();

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <PageHeader
        title="Change your password"
        description={session.user.email}
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Password' }]}
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/account">
              <ArrowLeft className="size-4" /> Back
            </Link>
          </Button>
        }
      />

      {session.user.mustChangePass ? (
        <Alert variant="warning" title="You must choose a new password">
          Your account is using a temporary or administrator-set password. Pick your own before continuing — everything else stays
          readable but this banner will follow you until it is done.
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>New password</CardTitle>
          <CardDescription>At least 10 characters, mixing upper and lower case with a digit or symbol.</CardDescription>
        </CardHeader>
        <CardContent>
          <ChangePasswordForm mustChange={session.user.mustChangePass} />
        </CardContent>
      </Card>
    </div>
  );
}
