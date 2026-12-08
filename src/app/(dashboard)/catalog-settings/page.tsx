import type { Metadata } from 'next';
import Link from 'next/link';
import { Boxes, Building2, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { requirePermission } from '@/lib/auth/context';

export const metadata: Metadata = { title: 'Catalog settings' };
export const dynamic = 'force-dynamic';

const sections = [
  { title: 'Categories', description: 'Create and organize product categories and parent-child relationships.', href: '/products/categories', icon: Boxes },
  { title: 'Brands', description: 'Maintain optional brand names available on product records.', href: '/products/brands', icon: Building2 },
  { title: 'Attributes', description: 'Manage reusable options such as Color, Size and Material.', href: '/products/attributes', icon: SlidersHorizontal },
];

export default async function CatalogSettingsPage() {
  await requirePermission('categories.manage');
  return (
    <div className="space-y-4">
      <PageHeader title="Catalog settings" description="Reusable taxonomy and variant options shared by products." breadcrumbs={[{ label: 'Administration', href: '/settings' }, { label: 'Catalog settings' }]} />
      <div className="grid gap-3 md:grid-cols-3">
        {sections.map(({ title, description, href, icon: Icon }) => (
          <Link key={href} href={href} className="group">
            <Card className="h-full transition-colors group-hover:border-primary/40 group-hover:bg-muted/30">
              <CardHeader>
                <Icon className="size-5 text-primary" />
                <CardTitle className="flex items-center justify-between text-base">{title}<ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" /></CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
              <CardContent><span className="text-xs font-medium text-primary">Manage {title.toLowerCase()}</span></CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
