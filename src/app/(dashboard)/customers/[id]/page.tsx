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
import { requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { formatDate, formatStamp } from '@/lib/formatting/date';
import { ShoppingCart } from 'lucide-react';

export const metadata: Metadata = { title: 'Customer' };
export const dynamic = 'force-dynamic';

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('customers.view');
  const { id } = await params;

  const customer = await prisma.customer.findUnique({
    where: { id },
    include: {
      orders: {
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          orderNumber: true,
          status: true,
          paymentStatus: true,
          grandTotal: true,
          createdAt: true,
          store: { select: { code: true } },
        },
      },
      returns: { orderBy: { requestedAt: 'desc' }, take: 20, select: { id: true, reference: true, status: true, refundableAmount: true, requestedAt: true } },
    },
  });

  if (!customer) notFound();

  const delivered = customer.orders.filter((order) => ['DELIVERED', 'PARTIALLY_DELIVERED'].includes(order.status));
  const cancelled = customer.orders.filter((order) => order.status === 'CANCELLED').length;
  const averageOrder = delivered.length
    ? delivered.reduce((acc, order) => acc + Number(order.grandTotal), 0) / delivered.length
    : 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title={customer.name}
        description={`${customer.code} · customer since ${formatDate(customer.createdAt)}`}
        breadcrumbs={[{ label: 'Customers', href: '/customers' }, { label: customer.name }]}
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/customers">
              <ArrowLeft className="size-4" /> Back
            </Link>
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Orders</p>
            <p className="mt-1 text-lg font-semibold tabular">{customer.orders.length}</p>
            {cancelled > 0 ? <p className="text-2xs text-muted-foreground">{cancelled} cancelled</p> : null}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Lifetime value</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={customer.totalSpent} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Average order</p>
            <p className="mt-1 text-lg font-semibold tabular">
              <Money value={averageOrder} />
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Returns</p>
            <p className="mt-1 text-lg font-semibold tabular">
              {customer.returns.length}
              {customer.returns.length > 0 ? (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  ({((customer.returns.length / Math.max(1, customer.orders.length)) * 100).toFixed(0)}%)
                </span>
              ) : null}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Order history</CardTitle>
            <CardDescription>Most recent first</CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            {customer.orders.length === 0 ? (
              <EmptyState icon={ShoppingCart} title="No orders" description="This customer has not ordered yet." className="py-8" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Order</TableHead>
                    <TableHead>Store</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {customer.orders.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell>
                        <Link href={`/orders/${order.id}`} className="font-medium text-primary hover:underline">
                          {order.orderNumber}
                        </Link>
                        <span className="block text-2xs text-muted-foreground">{formatDate(order.createdAt)}</span>
                      </TableCell>
                      <TableCell className="text-xs">{order.store.code}</TableCell>
                      <TableCell>
                        <StatusBadge status={order.status} />
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={order.paymentStatus} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Money value={order.grandTotal} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Contact</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p className="flex items-center gap-1.5 text-xs">
                <Phone className="size-3 text-muted-foreground" /> {customer.phone}
              </p>
              {customer.altPhone ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Phone className="size-3" /> {customer.altPhone}
                </p>
              ) : null}
              {customer.email ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Mail className="size-3" /> {customer.email}
                </p>
              ) : null}
              {customer.addressLine ? (
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <MapPin className="mt-0.5 size-3 shrink-0" />
                  <span>
                    {customer.addressLine}
                    {customer.area ? `, ${customer.area}` : ''}
                    {customer.city ? `, ${customer.city}` : ''}
                    {customer.district ? `, ${customer.district}` : ''}
                  </span>
                </p>
              ) : null}
              <div className="border-t pt-2">
                {customer.isBlocked ? <Badge variant="destructive">Blocked from ordering</Badge> : null}
                {!customer.isBlocked ? (
                  <Badge variant={customer.isActive ? 'success' : 'muted'}>{customer.isActive ? 'Active' : 'Inactive'}</Badge>
                ) : null}
                <p className="mt-1 text-2xs text-muted-foreground">Last updated {formatStamp(customer.updatedAt)}</p>
              </div>
              {customer.notes ? <p className="whitespace-pre-wrap border-t pt-2 text-xs">{customer.notes}</p> : null}
            </CardContent>
          </Card>

          {customer.returns.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Returns</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {customer.returns.map((record) => (
                  <div key={record.id} className="flex items-center justify-between text-xs">
                    <div>
                      <Link href={`/returns/${record.id}`} className="font-medium text-primary hover:underline">
                        {record.reference}
                      </Link>
                      <p className="text-2xs text-muted-foreground">{formatDate(record.requestedAt)}</p>
                    </div>
                    <div className="text-right">
                      <StatusBadge status={record.status} />
                      <p className="mt-0.5 text-2xs">
                        <Money value={record.refundableAmount} muted />
                      </p>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
