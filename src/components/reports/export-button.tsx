'use client';

import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * A link, not a fetch: the endpoint sets `Content-Disposition: attachment`, so the browser
 * downloads the file with the server-chosen name and the session cookie travels on a normal
 * navigation. A fetch-and-blob dance would break on large files and lose the filename.
 */
export function ExportButton({ href, label = 'CSV' }: { href: string; label?: string }) {
  return (
    <Button asChild variant="outline" size="sm">
      <a href={href} download>
        <Download className="size-4" /> {label}
      </a>
    </Button>
  );
}
