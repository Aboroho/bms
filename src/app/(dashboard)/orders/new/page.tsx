import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { NewOrderForm } from './new-order-form';
import { assertStoreAccess, hasPermission, requirePermission } from '@/lib/auth/context';
import { prisma } from '@/lib/db/prisma';
import { Alert } from '@/components/ui/alert';
import { notFound } from 'next/navigation';
import { eligibleDeliveredQuantity } from '@/modules/orders/line-status-service';
import { getString } from '@/lib/http/params';
import { AppError } from '@/lib/errors/app-error';

export const metadata: Metadata = { title: 'New order' };
export const dynamic = 'force-dynamic';

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requirePermission('orders.create');
  const params = await searchParams;
  const exchangeFrom = getString(params, 'exchangeFrom');
  let exchange: {
    id: string;
    orderNumber: string;
    storeId: string;
    customerId: string | null;
    customerName: string;
    customerPhone: string;
    customerEmail: string | null;
    shippingAddress: string | null;
    shippingArea: string | null;
    shippingCity: string | null;
    shippingDistrict: string | null;
    shippingPostcode: string | null;
    lines: Array<{ orderItemId: string; productName: string; sku: string; attributes: string | null; eligibleQuantity: string }>;
  } | null = null;
  if (exchangeFrom) {
    if (!hasPermission(session, 'returns.initiate')) throw AppError.forbidden('Your role cannot initiate an exchange.');
    const original = await prisma.order.findUnique({
      where: { id: exchangeFrom },
      include: { items: { include: { statusPortions: true } } },
    });
    if (!original || !['DELIVERED', 'PARTIALLY_DELIVERED'].includes(original.status)) notFound();
    assertStoreAccess(session, original.storeId);
    exchange = {
      id: original.id,
      orderNumber: original.orderNumber,
      storeId: original.storeId,
      customerId: original.customerId,
      customerName: original.customerName,
      customerPhone: original.customerPhone,
      customerEmail: original.customerEmail,
      shippingAddress: original.shippingAddress,
      shippingArea: original.shippingArea,
      shippingCity: original.shippingCity,
      shippingDistrict: original.shippingDistrict,
      shippingPostcode: original.shippingPostcode,
      lines: original.items.map((item) => ({
        orderItemId: item.id,
        productName: item.productName,
        sku: item.sku,
        attributes: item.attributesSnapshot,
        eligibleQuantity: eligibleDeliveredQuantity(item.statusPortions).toString(),
      })).filter((line) => Number(line.eligibleQuantity) > 0),
    };
    if (exchange.lines.length === 0) notFound();
  }

  const [stores, channels, paymentMethods] = await Promise.all([
    prisma.store.findMany({
      where: {
        isActive: true,
        ...(session.canAccessAllStores ? {} : { id: { in: session.accessibleStoreIds } }),
      },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    }),
    prisma.salesChannel.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.paymentMethod.findMany({ where: { isActive: true }, select: { id: true, name: true, kind: true }, orderBy: { sortOrder: 'asc' } }),
  ]);

  if (stores.length === 0) {
    return (
      <div className="space-y-4">
        <PageHeader title="New order" breadcrumbs={[{ label: 'Orders', href: '/orders' }, { label: 'New' }]} />
        <Alert variant="warning" title="No store available">
          Your account has no access to an active store. Ask an administrator to assign a store before creating orders.
        </Alert>
      </div>
    );
  }

  const preferredStoreId = exchange?.storeId ?? session.activeStoreId;
  const defaultStoreId = preferredStoreId && stores.some((s) => s.id === preferredStoreId)
    ? preferredStoreId
    : stores[0].id;

  return (
    <div className="space-y-4">
      <PageHeader
        title={exchange ? `Exchange for ${exchange.orderNumber}` : 'New order'}
        description={exchange ? 'Select original quantities and add normal-priced replacement products. No original-price offset is applied.' : 'Create an in-store, online or pre-order sale. New orders start Pending; stock is reserved on confirmation.'}
        breadcrumbs={[{ label: 'Orders', href: '/orders' }, { label: 'New order' }]}
      />
      <NewOrderForm
        stores={stores}
        channels={channels}
        paymentMethods={paymentMethods}
        defaultStoreId={defaultStoreId}
        canDiscount={session.permissionCodes.includes('orders.discount') || session.roleCodes.includes('ADMIN')}
        canCreateCustomer={session.permissionCodes.includes('customers.manage') || session.roleCodes.includes('ADMIN')}
        exchange={exchange}
      />
    </div>
  );
}
