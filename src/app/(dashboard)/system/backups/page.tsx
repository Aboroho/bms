import type { Metadata } from 'next';
import { Archive, ShieldAlert } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { requirePermission } from '@/lib/auth/context';

export const metadata: Metadata = { title: 'Backup management' };
export const dynamic = 'force-dynamic';

export default async function BackupManagementPage() {
  await requirePermission('settings.business');
  return (
    <div className="space-y-4">
      <PageHeader title="Backup management" description="Backup status must be verified by the hosting environment; ROMS does not claim success without an actual verified backup." breadcrumbs={[{ label: 'Administration', href: '/settings' }, { label: 'Backup management' }]} />
      <Alert variant="warning" title="No host backup API is configured">
        Backup history and restore controls are not available from this deployment. The application cannot verify a Hostinger or MySQL backup job, so no backup is reported as successful here.
      </Alert>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Archive className="size-5 text-primary" /> Operational backup requirements</CardTitle>
          <CardDescription>Use a host-managed or separately operated process and verify the archive before relying on it.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2"><Badge variant="warning">Not verified by application</Badge><span className="text-muted-foreground">Database, uploaded media, environment secrets and deployed revision have separate backup needs.</span></div>
          <p className="text-xs text-muted-foreground">The documented procedure covers daily MySQL dumps, off-host copies, integrity checks and a monthly restore drill. Configure it in the hosting environment, not through an unverified UI button.</p>
          <p className="rounded-md border bg-muted/30 p-3 text-xs"><span className="font-medium">Repository runbook:</span> <code>docs/BACKUP_AND_RECOVERY.md</code> — includes the backup schedule, retention, restore procedure and verification queries.</p>
        </CardContent>
      </Card>
      <Alert variant="info"><ShieldAlert className="size-4" />Never store database credentials or backup files in the source repository.</Alert>
    </div>
  );
}
