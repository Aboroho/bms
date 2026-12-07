/**
 * Idempotent seed.
 *
 * Safe to run on every deploy: it upserts reference data (permissions, roles, chart of
 * accounts, payment methods, channels, expense categories, settings) and creates the first
 * administrator + two stores only when they do not exist. It never overwrites a password that
 * an owner has already changed.
 *
 *   npm run db:seed
 */
import { PrismaClient, type PaymentMethodKind } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { PERMISSIONS } from '../src/lib/permissions/catalogue';
import { DEFAULT_ROLES, ROLE_CODES } from '../src/lib/permissions/roles';
import { CHART_OF_ACCOUNTS } from '../src/modules/accounting/chart-of-accounts';
import { SETTING_DEFINITIONS } from '../src/lib/settings/catalogue';

const prisma = new PrismaClient();

function env(name: string, fallback: string): string {
  const value = process.env[name];
  return value && value.length > 0 ? value : fallback;
}

const BANNED_PASSWORDS = ['admin123', 'password', 'changeme', 'admin1234', 'roms1234'];

function validateAdminPassword(password: string): void {
  if (password.length < 10 || BANNED_PASSWORDS.includes(password.toLowerCase())) {
    throw new Error(
      'SEED_ADMIN_PASSWORD must be at least 10 characters and not a well-known default. Refusing to create a weak administrator.',
    );
  }
}

async function seedPermissions() {
  const codes = Object.keys(PERMISSIONS) as Array<keyof typeof PERMISSIONS>;
  let created = 0;
  for (const code of codes) {
    const meta = PERMISSIONS[code];
    const existing = await prisma.permission.findUnique({ where: { code }, select: { id: true } });
    if (existing) {
      await prisma.permission.update({ where: { code }, data: { module: meta.module, description: meta.description } });
    } else {
      await prisma.permission.create({ data: { code, module: meta.module, description: meta.description } });
      created++;
    }
  }
  console.log(`  permissions: ${codes.length} total (${created} created)`);
  return codes;
}

async function seedRoles(allCodes: Array<keyof typeof PERMISSIONS>) {
  for (const definition of DEFAULT_ROLES) {
    const role = await prisma.role.upsert({
      where: { code: definition.code },
      create: { code: definition.code, name: definition.name, description: definition.description, isSystem: true },
      update: { name: definition.name, description: definition.description },
    });

    const wanted = definition.permissions === '*' ? allCodes : definition.permissions;
    const permissions = await prisma.permission.findMany({ where: { code: { in: wanted as string[] } }, select: { id: true } });

    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: permissions.map((permission) => ({ roleId: role.id, permissionId: permission.id })),
      skipDuplicates: true,
    });
    console.log(`  role ${role.code}: ${permissions.length} permission(s)`);
  }
}

async function seedChartOfAccounts() {
  let created = 0;
  for (const seed of CHART_OF_ACCOUNTS) {
    const existing = await prisma.account.findUnique({ where: { code: seed.code }, select: { id: true } });
    const parent = seed.parentCode
      ? await prisma.account.findUnique({ where: { code: seed.parentCode }, select: { id: true } })
      : null;
    if (existing) {
      // System flags and grouping are re-applied so a code that becomes a mapped account is
      // protected from deletion on an existing install too. Type and normal balance are left
      // alone — a live account's classification is not silently rewritten by a seed.
      await prisma.account.update({
        where: { code: seed.code },
        data: {
          name: seed.name,
          parentId: parent?.id ?? null,
          description: seed.description ?? null,
          isGroup: seed.isGroup ?? false,
          isSystem: seed.isSystem ?? false,
        },
      });
      continue;
    }
    await prisma.account.create({
      data: {
        code: seed.code,
        name: seed.name,
        type: seed.type,
        normalBalance: seed.normalBalance,
        parentId: parent?.id ?? null,
        isGroup: seed.isGroup ?? false,
        isSystem: seed.isSystem ?? false,
        description: seed.description ?? null,
      },
    });
    created++;
  }
  console.log(`  chart of accounts: ${CHART_OF_ACCOUNTS.length} accounts (${created} created)`);
}

async function seedPaymentMethods() {
  const methods: Array<{ code: string; name: string; kind: PaymentMethodKind }> = [
    { code: 'CASH', name: 'Cash', kind: 'CASH' },
    { code: 'BKASH', name: 'bKash', kind: 'BKASH' },
    { code: 'NAGAD', name: 'Nagad', kind: 'NAGAD' },
    { code: 'ROCKET', name: 'Rocket', kind: 'ROCKET' },
    { code: 'CARD', name: 'Card / POS', kind: 'CARD' },
    { code: 'BANK', name: 'Bank transfer', kind: 'BANK_TRANSFER' },
    { code: 'COD', name: 'Cash on delivery', kind: 'COURIER_COD' },
    { code: 'STORE_CREDIT', name: 'Store credit', kind: 'OTHER' },
  ];
  let index = 0;
  for (const method of methods) {
    await prisma.paymentMethod.upsert({
      where: { code: method.code },
      create: { ...method, sortOrder: index++ },
      update: { name: method.name },
    });
  }
  console.log(`  payment methods: ${methods.length}`);
}

async function seedSalesChannels() {
  const channels = [
    { code: 'WALK_IN', name: 'Walk-in' },
    { code: 'FACEBOOK', name: 'Facebook / Messenger' },
    { code: 'WHATSAPP', name: 'WhatsApp' },
    { code: 'WEBSITE', name: 'Website' },
    { code: 'PHONE', name: 'Phone order' },
  ];
  let index = 0;
  for (const channel of channels) {
    await prisma.salesChannel.upsert({
      where: { code: channel.code },
      create: { ...channel, sortOrder: index++ },
      update: { name: channel.name },
    });
  }
  console.log(`  sales channels: ${channels.length}`);
}

async function seedExpenseCategories() {
  const categories = [
    { code: 'RENT', name: 'Rent', accountCode: '5210' },
    { code: 'UTILITIES', name: 'Utilities', accountCode: '5220' },
    { code: 'SALARIES', name: 'Salaries & wages', accountCode: '5230' },
    { code: 'TRANSPORT', name: 'Transport & freight', accountCode: '5240' },
    { code: 'MARKETING', name: 'Marketing', accountCode: '5250' },
    { code: 'PACKAGING', name: 'Packaging', accountCode: '5260' },
    { code: 'COURIER', name: 'Courier charges', accountCode: '5100' },
    { code: 'OFFICE', name: 'Office & admin', accountCode: '5300' },
    { code: 'MISC', name: 'Miscellaneous', accountCode: '5390' },
  ];
  for (const category of categories) {
    await prisma.expenseCategory.upsert({
      where: { code: category.code },
      create: category,
      update: { name: category.name, accountCode: category.accountCode },
    });
  }
  console.log(`  expense categories: ${categories.length}`);
}

async function seedSettings() {
  for (const definition of SETTING_DEFINITIONS) {
    const existing = await prisma.businessSetting.findUnique({ where: { key: definition.key }, select: { key: true } });
    if (existing) continue;
    await prisma.businessSetting.create({
      data: {
        key: definition.key,
        value: definition.defaultValue,
        dataType: definition.dataType,
        group: definition.group,
        label: definition.label,
      },
    });
  }
  console.log(`  settings: ${SETTING_DEFINITIONS.length}`);
}

async function seedStores() {
  const stores = [
    { code: 'MAIN', name: env('SEED_STORE_1_NAME', 'Main Store'), type: 'RETAIL' as const },
    { code: 'OUTLET', name: env('SEED_STORE_2_NAME', 'Outlet Store'), type: 'OUTLET' as const },
  ];
  for (const store of stores) {
    await prisma.store.upsert({ where: { code: store.code }, create: store, update: { name: store.name } });
  }
  console.log(`  stores: ${stores.length}`);
  return prisma.store.findMany({ where: { code: { in: stores.map((store) => store.code) } } });
}

async function seedAdmin(storeIds: string[]) {
  const email = env('SEED_ADMIN_EMAIL', 'admin@example.com').toLowerCase();
  const password = env('SEED_ADMIN_PASSWORD', '');
  const name = env('SEED_ADMIN_NAME', 'System Administrator');

  const existing = await prisma.user.findUnique({ where: { email }, include: { roles: { include: { role: true } } } });
  if (existing) {
    // Never silently reset an existing administrator's password.
    const adminRole = await prisma.role.findUnique({ where: { code: ROLE_CODES.ADMIN } });
    if (adminRole && !existing.roles.some((entry) => entry.role.code === ROLE_CODES.ADMIN)) {
      await prisma.userRole.create({ data: { userId: existing.id, roleId: adminRole.id } });
      console.log(`  admin ${email}: existing user promoted to ADMIN (password unchanged)`);
    } else {
      console.log(`  admin ${email}: already exists, password left untouched`);
    }
    return;
  }

  validateAdminPassword(password);
  const adminRole = await prisma.role.findUnique({ where: { code: ROLE_CODES.ADMIN } });
  if (!adminRole) throw new Error('ADMIN role missing — run the role seed first.');

  const user = await prisma.user.create({
    data: {
      email,
      name,
      passwordHash: await bcrypt.hash(password, 12),
      status: 'ACTIVE',
      mustChangePass: true,
      defaultStoreId: storeIds[0] ?? null,
      roles: { create: { roleId: adminRole.id } },
      storeAccess: { create: storeIds.map((storeId) => ({ storeId })) },
    },
  });
  console.log(`  admin ${user.email}: created (must change password at first login)`);
}

async function main() {
  console.log('Seeding reference data…');
  const codes = await seedPermissions();
  await seedRoles(codes);
  await seedChartOfAccounts();
  await seedPaymentMethods();
  await seedSalesChannels();
  await seedExpenseCategories();
  await seedSettings();
  const stores = await seedStores();
  await seedAdmin(stores.map((store) => store.id));
  console.log('Seed complete.');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
