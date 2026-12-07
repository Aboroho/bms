import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Mail, MapPin, Phone } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Money } from '@/components/shared/money';
import { StatusBadge, Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/empty-state';
import { SupplierDialog } from '../supplier-dialog';
import { hasPermission, requirePermission } from '@/lib/auth/context';
import { supplierLedger } from '@/modules/purchasing/supplier-service';
import { formatDate, formatStamp } from '@/lib/formatting/date';
import { Building2 } from 'lucide-react';

export const metadata: Metadata = { title: 'Supplier' };
export const dynamic = 'force-dynamic';

export default async function SupplierDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('suppliers.view');
  const { id } = await params;
  const { supplier, purchases, payments, totals } = await supplierLedger(id).catch(() => {
    notFound();
  });

  const canManage = hasPermission(session, 'suppliers.manage');

  return (
    <div className="space-y-4">
      <PageHeader
        title={supplier.name}
        description={`${supplier.code} · ${supplier.paymentTermsDays > 0 ? `net ${supplier.paymentTermsDays} days` : 'payment on delivery'}`}
        breadcrumbs={[{ label: 'Suppliers', href: '/suppliers' }, { label: supplier.name }]}
        actions={
          <>
            <Button asChild variant="ghost" size="sm">
              <Link href="/suppliers">
                <ArrowLeft className="size-4" /> Back
              </Link>
            </Button>
            {canManage ? (
              <SupplierDialog
                triggerLabel="Edit"
                variant="outline"
                supplier={{
                  id: supplier.id,
                  name: supplier.name,
                  contactPerson: supplier.contactPerson,
                  phone: supplier.phone,
                  email: supplier.email,
                  addressLine: supplier.addressLine,
                  city: supplier.city,
                  paymentTermsDays: supplier.paymentTermsDays,
                  openingBalance: String(supplier.openingBalance),
                  notes: supplier.notes,
                  isActive: supplier.isActive,
                }}
              />
            ) : null}
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total purchased</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={totals.purchased} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total paid</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={totals.paid} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Opening balance</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={totals.opening} muted />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Outstanding</p>
            <p className={`mt-1 text-lg font-semibold tabular ${totals.outstanding > 0 ? 'text-warning' : 'text-success'}`}>
              <Money value={totals.outstanding} />
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Purchase orders</CardTitle>
              <CardDescription>Most recent first</CardDescription>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              {purchases.length === 0 ? (
                <EmptyState icon={Building2} title="No purchases yet" description="Purchase orders placed with this supplier will appear here." className="py-8" />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Reference</TableHead>
                      <TableHead>Store</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Due</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {purchases.map((purchase) => {
                      const due = Number(purchase.grandTotal) - Number(purchase.paidTotal);
                      return (
                        <TableRow key={purchase.id}>
                          <TableCell>
                            <Link href={`/purchases/${purchase.id}`} className="font-medium text-primary hover:underline">
                              {purchase.reference}
                            </Link>
                          </TableCell>
                          <TableCell className="text-xs">{purchase.store.code}</TableCell>
                          <TableCell className="text-xs">{formatDate(purchase.orderDate)}</TableCell>
                          <TableCell>
                            <StatusBadge status={purchase.status} />
                          </TableCell>
                          <TableCell className="text-right">
                            <Money value={purchase.grandTotal} />
                          </TableCell>
                          <TableCell className="text-right">
                            {due > 0.004 ? (
                              <span className="text-warning">
                                <Money value={due} />
                              </span>
                            ) : (
                              <Badge variant="success">Paid</Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Payments made</CardTitle>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              {payments.length === 0 ? (
                <EmptyState icon={Building2} title="No payments recorded" description="Supplier payments will appear here." className="py-8" />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Reference</TableHead>
                      <TableHead>Against</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payments.map((payment) => (
                      <TableRow key={payment.id}>
                        <TableCell className="font-mono text-2xs">{payment.reference}</TableCell>
                        <TableCell className="text-xs">{payment.purchase?.reference ?? 'On account'}</TableCell>
                        <TableCell className="text-xs capitalize">{payment.paymentMethod.replaceAll('_', ' ').toLowerCase()}</TableCell>
                        <TableCell className="text-xs">{formatDate(payment.paidAt)}</TableCell>
                        <TableCell className="text-right">
                          <Money value={payment.amount} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {supplier.contactPerson ? <p className="font-medium">{supplier.contactPerson}</p> : null}
            {supplier.phone ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Phone className="size-3" /> {supplier.phone}
              </p>
            ) : null}
            {supplier.email ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Mail className="size-3" /> {supplier.email}
              </p>
            ) : null}
            {supplier.addressLine ? (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <MapPin className="mt-0.5 size-3 shrink-0" /> {supplier.addressLine}
                {supplier.city ? `, ${supplier.city}` : ''}
              </p>
            ) : null}
            <div className="border-t pt-2">
              <Badge variant={supplier.isActive ? 'success' : 'muted'}>{supplier.isActive ? 'Active' : 'Inactive'}</Badge>
              <p className="mt-1 text-2xs text-muted-foreground">Added {formatStamp(supplier.createdAt)}</p>
            </div>
            {supplier.notes ? <p className="whitespace-pre-wrap border-t pt-2 text-xs">{supplier.notes}</p> : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
