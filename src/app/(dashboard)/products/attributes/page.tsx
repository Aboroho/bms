import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { AttributesManager } from './attributes-manager';

export const metadata: Metadata = { title: 'Catalog attributes' };
export const dynamic = 'force-dynamic';

export default async function AttributesPage() {
  await requirePermission('categories.manage');
  const attributes = await prisma.attribute.findMany({
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { values: { select: { value: true } } },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Catalog attributes"
        description="Reusable product options. Attribute values are saved on variants and are listed here when they are in use."
        breadcrumbs={[{ label: 'Catalog Settings', href: '/catalog-settings' }, { label: 'Attributes' }]}
      />
      <AttributesManager
        attributes={attributes.map((attribute) => ({
          id: attribute.id,
          name: attribute.name,
          isActive: attribute.isActive,
          values: Array.from(new Set(attribute.values.map((entry) => entry.value))).sort((a, b) => a.localeCompare(b)),
        }))}
      />
    </div>
  );
}
