-- =====================================================================================
-- ROMS — initial database schema (MySQL 8 / MariaDB 10.6+)
--
-- Generated from prisma/schema.prisma (Prisma DMMF) by scripts/generate-sql-from-dmmf.mjs.
-- The application uses ONE existing database: this migration creates tables, indexes and
-- foreign keys inside it. It never creates or drops a database.
--
-- Conventions: DECIMAL for money, UTC DATETIME(3) timestamps, utf8mb4/InnoDB.
-- =====================================================================================

CREATE TABLE `users` (
  `id` VARCHAR(191) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `passwordHash` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(40) NULL,
  `status` ENUM('ACTIVE', 'SUSPENDED', 'DISABLED') NOT NULL DEFAULT 'ACTIVE',
  `mustChangePass` TINYINT(1) NOT NULL DEFAULT false,
  `lastLoginAt` DATETIME(3) NULL,
  `avatarUrl` VARCHAR(512) NULL,
  `defaultStoreId` VARCHAR(191) NULL,
  `failedLogins` INT NOT NULL DEFAULT 0,
  `lockedUntil` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `users_email_key` (`email`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `roles` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(60) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `description` VARCHAR(500) NULL,
  `isSystem` TINYINT(1) NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `roles_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `permissions` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(80) NOT NULL,
  `module` VARCHAR(60) NOT NULL,
  `description` VARCHAR(255) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `permissions_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `role_permissions` (
  `roleId` VARCHAR(191) NOT NULL,
  `permissionId` VARCHAR(191) NOT NULL,
  PRIMARY KEY (`roleId`, `permissionId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `user_roles` (
  `userId` VARCHAR(191) NOT NULL,
  `roleId` VARCHAR(191) NOT NULL,
  PRIMARY KEY (`userId`, `roleId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sessions` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `tokenHash` VARCHAR(128) NOT NULL,
  `ipAddress` VARCHAR(64) NULL,
  `userAgent` VARCHAR(400) NULL,
  `activeStoreId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `expiresAt` DATETIME(3) NOT NULL,
  `revokedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `sessions_tokenHash_key` (`tokenHash`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `login_attempts` (
  `id` VARCHAR(191) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `ipAddress` VARCHAR(64) NULL,
  `success` TINYINT(1) NOT NULL,
  `reason` VARCHAR(120) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `userId` VARCHAR(191) NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stores` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(20) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `type` ENUM('RETAIL', 'OUTLET', 'WAREHOUSE', 'ONLINE') NOT NULL DEFAULT 'RETAIL',
  `addressLine` VARCHAR(255) NULL,
  `city` VARCHAR(80) NULL,
  `phone` VARCHAR(40) NULL,
  `email` VARCHAR(191) NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `openedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `stores_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `store_access` (
  `userId` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  PRIMARY KEY (`userId`, `storeId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `employees` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(30) NOT NULL,
  `userId` VARCHAR(191) NULL,
  `storeId` VARCHAR(191) NULL,
  `fullName` VARCHAR(160) NOT NULL,
  `phone` VARCHAR(40) NULL,
  `email` VARCHAR(191) NULL,
  `designation` VARCHAR(120) NULL,
  `employmentType` ENUM('FULL_TIME', 'PART_TIME', 'CONTRACT', 'DAILY') NOT NULL DEFAULT 'FULL_TIME',
  `monthlySalary` DECIMAL(14,2) NULL,
  `joinedAt` DATETIME(3) NULL,
  `leftAt` DATETIME(3) NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `employees_code_key` (`code`),
  UNIQUE INDEX `employees_userId_key` (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `employee_payrolls` (
  `id` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NULL,
  `periodStart` DATETIME(3) NOT NULL,
  `periodEnd` DATETIME(3) NOT NULL,
  `grossAmount` DECIMAL(14,2) NOT NULL,
  `deduction` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `netAmount` DECIMAL(14,2) NOT NULL,
  `paidAt` DATETIME(3) NULL,
  `paymentMethod` VARCHAR(40) NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `employee_payrolls_employeeId_periodStart_periodEnd_key` (`employeeId`, `periodStart`, `periodEnd`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `business_settings` (
  `key` VARCHAR(80) NOT NULL,
  `value` TEXT NOT NULL,
  `dataType` VARCHAR(20) NOT NULL DEFAULT 'string',
  `group` VARCHAR(40) NOT NULL DEFAULT 'general',
  `label` VARCHAR(160) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  `updatedBy` VARCHAR(191) NULL,
  PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `sales_channels` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(40) NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `sales_channels_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `payment_methods` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(40) NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `kind` ENUM('CASH', 'BKASH', 'NAGAD', 'ROCKET', 'CARD', 'BANK_TRANSFER', 'COURIER_COD', 'OTHER') NOT NULL DEFAULT 'CASH',
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `payment_methods_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `expense_categories` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(40) NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `accountCode` VARCHAR(20) NOT NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `expense_categories_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `categories` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `slug` VARCHAR(140) NOT NULL,
  `parentId` VARCHAR(191) NULL,
  `description` VARCHAR(500) NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `categories_slug_key` (`slug`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `brands` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `slug` VARCHAR(140) NOT NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `brands_slug_key` (`slug`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `attributes` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(60) NOT NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `attributes_name_key` (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `products` (
  `id` VARCHAR(191) NOT NULL,
  `sku` VARCHAR(64) NOT NULL,
  `name` VARCHAR(200) NOT NULL,
  `slug` VARCHAR(220) NOT NULL,
  `categoryId` VARCHAR(191) NULL,
  `brandId` VARCHAR(191) NULL,
  `status` ENUM('DRAFT', 'ACTIVE', 'ARCHIVED') NOT NULL DEFAULT 'ACTIVE',
  `description` TEXT NULL,
  `basePrice` DECIMAL(14,2) NOT NULL,
  `baseDiscountPrice` DECIMAL(14,2) NULL,
  `baseCost` DECIMAL(14,4) NOT NULL DEFAULT 0,
  `unitOfMeasure` VARCHAR(20) NOT NULL DEFAULT 'pcs',
  `lowStockAlert` DECIMAL(12,3) NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `hasVariants` TINYINT(1) NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `createdById` VARCHAR(191) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `products_sku_key` (`sku`),
  UNIQUE INDEX `products_slug_key` (`slug`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `product_variants` (
  `id` VARCHAR(191) NOT NULL,
  `productId` VARCHAR(191) NOT NULL,
  `sku` VARCHAR(64) NOT NULL,
  `name` VARCHAR(160) NULL,
  `priceOverride` DECIMAL(14,2) NULL,
  `discountPriceOverride` DECIMAL(14,2) NULL,
  `costOverride` DECIMAL(14,4) NULL,
  `barcode` VARCHAR(80) NULL,
  `weightGrams` INT NULL,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `product_variants_sku_key` (`sku`),
  UNIQUE INDEX `product_variants_barcode_key` (`barcode`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `product_variant_attributes` (
  `variantId` VARCHAR(191) NOT NULL,
  `attributeId` VARCHAR(191) NOT NULL,
  `value` VARCHAR(120) NOT NULL,
  `sortOrder` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`variantId`, `attributeId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `media_files` (
  `id` VARCHAR(191) NOT NULL,
  `kind` ENUM('PRODUCT', 'RETURN_EVIDENCE', 'RECEIPT', 'OTHER') NOT NULL DEFAULT 'PRODUCT',
  `storageDriver` VARCHAR(20) NOT NULL DEFAULT 'local',
  `storageKey` VARCHAR(400) NULL,
  `externalUrl` VARCHAR(600) NULL,
  `mimeType` VARCHAR(100) NOT NULL,
  `byteSize` INT NOT NULL,
  `width` INT NULL,
  `height` INT NULL,
  `checksum` VARCHAR(64) NULL,
  `originalName` VARCHAR(255) NULL,
  `uploadedById` VARCHAR(191) NULL,
  `isDeleted` TINYINT(1) NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `product_images` (
  `id` VARCHAR(191) NOT NULL,
  `productId` VARCHAR(191) NOT NULL,
  `mediaFileId` VARCHAR(191) NULL,
  `externalUrl` VARCHAR(600) NULL,
  `altText` VARCHAR(200) NULL,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `isPrimary` TINYINT(1) NOT NULL DEFAULT false,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `inventory_balances` (
  `id` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `quantityOnHand` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `quantityReserved` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `quantityInTransit` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `quantityDamaged` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `quantityAwaitingInspection` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `weightedAvgCost` DECIMAL(14,4) NOT NULL DEFAULT 0,
  `inventoryValue` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `lastMovementAt` DATETIME(3) NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `inventory_balances_storeId_variantId_key` (`storeId`, `variantId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `inventory_movements` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `storeId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `type` ENUM('PURCHASE_RECEIPT', 'SALE_RESERVED', 'SALE_RELEASED', 'COURIER_DISPATCH', 'SALE_DELIVERED', 'SALE_CANCELLED', 'CUSTOMER_RETURN', 'RETURN_RESTOCK', 'RETURN_DAMAGED', 'TRANSFER_OUT', 'TRANSFER_IN', 'TRANSFER_LOSS', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DAMAGE_WRITE_OFF', 'OPENING_BALANCE', 'PRODUCTION_IN', 'PRODUCTION_CONSUMED', 'STOCK_COUNT_CORRECTION') NOT NULL,
  `fromBin` ENUM('ON_HAND', 'RESERVED', 'IN_TRANSIT', 'DAMAGED', 'AWAITING_INSPECTION', 'HELD_BY_COURIER') NULL DEFAULT 'ON_HAND',
  `toBin` ENUM('ON_HAND', 'RESERVED', 'IN_TRANSIT', 'DAMAGED', 'AWAITING_INSPECTION', 'HELD_BY_COURIER') NULL DEFAULT 'ON_HAND',
  `quantity` DECIMAL(12,3) NOT NULL,
  `quantityBefore` DECIMAL(12,3) NOT NULL,
  `quantityAfter` DECIMAL(12,3) NOT NULL,
  `unitCost` DECIMAL(14,4) NULL,
  `totalCost` DECIMAL(14,2) NULL,
  `wacBefore` DECIMAL(14,4) NULL,
  `wacAfter` DECIMAL(14,4) NULL,
  `referenceType` VARCHAR(40) NULL,
  `referenceId` VARCHAR(40) NULL,
  `orderId` VARCHAR(191) NULL,
  `purchaseId` VARCHAR(191) NULL,
  `transferId` VARCHAR(191) NULL,
  `adjustmentId` VARCHAR(191) NULL,
  `returnId` VARCHAR(191) NULL,
  `countLineId` VARCHAR(191) NULL,
  `notes` VARCHAR(400) NULL,
  `performedById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `inventory_reservations` (
  `id` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `orderId` VARCHAR(191) NOT NULL,
  `orderItemId` VARCHAR(191) NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `releasedQty` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `consumedQty` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `status` ENUM('ACTIVE', 'RELEASED', 'CONSUMED', 'CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `courier_held_stock` (
  `id` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `consignmentId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitCost` DECIMAL(14,4) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `releasedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stock_adjustments` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `reason` ENUM('DAMAGE', 'LOSS', 'THEFT', 'EXPIRY', 'FOUND', 'DATA_CORRECTION', 'SUPPLIER_SHORTAGE', 'OTHER') NOT NULL,
  `notes` TEXT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'POSTED',
  `totalValue` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `performedById` VARCHAR(191) NULL,
  `postedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `stock_adjustments_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stock_adjustment_items` (
  `id` VARCHAR(191) NOT NULL,
  `adjustmentId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `bin` ENUM('ON_HAND', 'RESERVED', 'IN_TRANSIT', 'DAMAGED', 'AWAITING_INSPECTION', 'HELD_BY_COURIER') NOT NULL DEFAULT 'ON_HAND',
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitCost` DECIMAL(14,4) NOT NULL,
  `lineValue` DECIMAL(14,2) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `store_transfers` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `fromStoreId` VARCHAR(191) NOT NULL,
  `toStoreId` VARCHAR(191) NOT NULL,
  `status` ENUM('DRAFT', 'DISPATCHED', 'RECEIVED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `notes` TEXT NULL,
  `totalValue` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `dispatchedAt` DATETIME(3) NULL,
  `receivedAt` DATETIME(3) NULL,
  `dispatchedById` VARCHAR(191) NULL,
  `receivedById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `store_transfers_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `store_transfer_items` (
  `id` VARCHAR(191) NOT NULL,
  `transferId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `receivedQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `unitCost` DECIMAL(14,4) NOT NULL,
  `lineValue` DECIMAL(14,2) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stock_counts` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `status` ENUM('DRAFT', 'POSTED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `countedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `postedAt` DATETIME(3) NULL,
  `notes` TEXT NULL,
  `createdById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `stock_counts_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stock_count_items` (
  `id` VARCHAR(191) NOT NULL,
  `countId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `systemQty` DECIMAL(12,3) NOT NULL,
  `countedQty` DECIMAL(12,3) NOT NULL,
  `variance` DECIMAL(12,3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `production_batches` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'POSTED',
  `totalInputCost` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `producedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `production_batches_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `production_batch_inputs` (
  `id` VARCHAR(191) NOT NULL,
  `batchId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitCost` DECIMAL(14,4) NOT NULL,
  `lineCost` DECIMAL(14,2) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `production_batch_outputs` (
  `id` VARCHAR(191) NOT NULL,
  `batchId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitCost` DECIMAL(14,4) NOT NULL,
  `lineCost` DECIMAL(14,2) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `suppliers` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(30) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `contactPerson` VARCHAR(120) NULL,
  `phone` VARCHAR(40) NULL,
  `email` VARCHAR(191) NULL,
  `addressLine` VARCHAR(255) NULL,
  `city` VARCHAR(80) NULL,
  `paymentTermsDays` INT NOT NULL DEFAULT 0,
  `openingBalance` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `suppliers_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `purchases` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `supplierId` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `status` ENUM('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `supplierInvoiceNo` VARCHAR(80) NULL,
  `orderDate` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `expectedDate` DATETIME(3) NULL,
  `receivedAt` DATETIME(3) NULL,
  `subtotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `discountTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `otherChargesTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `grandTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `paidTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `createdById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `purchases_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `purchase_items` (
  `id` VARCHAR(191) NOT NULL,
  `purchaseId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `description` VARCHAR(200) NOT NULL,
  `sku` VARCHAR(64) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitCost` DECIMAL(14,4) NOT NULL,
  `lineSubtotal` DECIMAL(14,2) NOT NULL,
  `discount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `allocatedCharge` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `landedUnitCost` DECIMAL(14,4) NOT NULL,
  `receivedQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `purchase_charges` (
  `id` VARCHAR(191) NOT NULL,
  `purchaseId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `accountCode` VARCHAR(20) NOT NULL DEFAULT '5240',
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `purchase_receipts` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `purchaseId` VARCHAR(191) NOT NULL,
  `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `receivedById` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `purchase_receipts_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `purchase_receipt_items` (
  `id` VARCHAR(191) NOT NULL,
  `receiptId` VARCHAR(191) NOT NULL,
  `purchaseItemId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitCost` DECIMAL(14,4) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplier_payments` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `supplierId` VARCHAR(191) NOT NULL,
  `purchaseId` VARCHAR(191) NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `paymentMethod` VARCHAR(40) NOT NULL DEFAULT 'CASH',
  `paidAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `accountCode` VARCHAR(20) NOT NULL DEFAULT '1010',
  `externalRef` VARCHAR(80) NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `supplier_payments_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `customers` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(30) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `phone` VARCHAR(40) NOT NULL,
  `altPhone` VARCHAR(40) NULL,
  `email` VARCHAR(191) NULL,
  `addressLine` VARCHAR(255) NULL,
  `area` VARCHAR(120) NULL,
  `city` VARCHAR(80) NULL,
  `district` VARCHAR(80) NULL,
  `postcode` VARCHAR(20) NULL,
  `notes` TEXT NULL,
  `totalOrders` INT NOT NULL DEFAULT 0,
  `totalSpent` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `isBlocked` TINYINT(1) NOT NULL DEFAULT false,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `customers_code_key` (`code`),
  UNIQUE INDEX `customers_phone_key` (`phone`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `orders` (
  `id` VARCHAR(191) NOT NULL,
  `orderNumber` VARCHAR(30) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `customerId` VARCHAR(191) NULL,
  `orderType` ENUM('ONLINE', 'IN_STORE', 'PREORDER') NOT NULL DEFAULT 'ONLINE',
  `salesChannelId` VARCHAR(191) NULL,
  `status` ENUM('DRAFT', 'ON_HOLD', 'CONFIRMED', 'PENDING_DISPATCH', 'DISPATCHED', 'DELIVERED', 'PARTIALLY_DELIVERED', 'RETURN_REQUESTED', 'RETURNED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `courierStatus` ENUM('NOT_SUBMITTED', 'SUBMITTING', 'SUBMISSION_FAILED', 'SUBMITTED', 'IN_REVIEW', 'PENDING', 'DELIVERED', 'PARTIAL_DELIVERED', 'CANCELLED', 'HOLD', 'RETURNED', 'UNKNOWN') NOT NULL DEFAULT 'NOT_SUBMITTED',
  `paymentStatus` ENUM('UNPAID', 'PARTIALLY_PAID', 'PAID', 'COD_PENDING', 'COD_COLLECTED_UNSETTLED', 'COD_SETTLED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED') NOT NULL DEFAULT 'UNPAID',
  `inventoryStatus` ENUM('NOT_ALLOCATED', 'PARTIALLY_RESERVED', 'RESERVED', 'DISPATCHED', 'DELIVERED', 'RETURNED', 'RESTOCKED', 'RELEASED') NOT NULL DEFAULT 'NOT_ALLOCATED',
  `customerName` VARCHAR(160) NOT NULL,
  `customerPhone` VARCHAR(40) NOT NULL,
  `customerEmail` VARCHAR(191) NULL,
  `shippingAddress` VARCHAR(500) NULL,
  `shippingArea` VARCHAR(120) NULL,
  `shippingCity` VARCHAR(80) NULL,
  `shippingDistrict` VARCHAR(80) NULL,
  `shippingPostcode` VARCHAR(20) NULL,
  `subtotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `discountTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `deliveryCharge` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `codCharge` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `grandTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `paidTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `refundedTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `cogsTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `recognisedSales` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `internalNotes` TEXT NULL,
  `customerNotes` TEXT NULL,
  `cancellationReason` VARCHAR(400) NULL,
  `overrideReason` VARCHAR(400) NULL,
  `createdById` VARCHAR(191) NULL,
  `confirmedAt` DATETIME(3) NULL,
  `dispatchedAt` DATETIME(3) NULL,
  `deliveredAt` DATETIME(3) NULL,
  `cancelledAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `orders_orderNumber_key` (`orderNumber`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `order_items` (
  `id` VARCHAR(191) NOT NULL,
  `orderId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `productName` VARCHAR(200) NOT NULL,
  `variantName` VARCHAR(160) NULL,
  `sku` VARCHAR(64) NOT NULL,
  `attributesSnapshot` VARCHAR(400) NULL,
  `imageUrl` VARCHAR(600) NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitPrice` DECIMAL(14,2) NOT NULL,
  `effectiveUnitPrice` DECIMAL(14,2) NOT NULL,
  `lineDiscountTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `allocatedOrderDiscount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `lineTotal` DECIMAL(14,2) NOT NULL,
  `costBasisUnit` DECIMAL(14,4) NOT NULL DEFAULT 0,
  `cogsAmount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `deliveredQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `returnedQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `reservedQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `heldQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `order_discounts` (
  `id` VARCHAR(191) NOT NULL,
  `orderId` VARCHAR(191) NOT NULL,
  `type` ENUM('FIXED', 'PERCENTAGE') NOT NULL,
  `value` DECIMAL(14,2) NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `reason` VARCHAR(200) NULL,
  `appliedById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `order_status_history` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `orderId` VARCHAR(191) NOT NULL,
  `dimension` VARCHAR(30) NOT NULL,
  `fromStatus` VARCHAR(40) NULL,
  `toStatus` VARCHAR(40) NOT NULL,
  `reason` VARCHAR(400) NULL,
  `isOverride` TINYINT(1) NOT NULL DEFAULT false,
  `actorId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `payments` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `source` ENUM('MANUAL', 'COURIER_COD', 'GATEWAY', 'IN_STORE') NOT NULL DEFAULT 'MANUAL',
  `paymentMethodId` VARCHAR(191) NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `payerName` VARCHAR(160) NULL,
  `payerPhone` VARCHAR(40) NULL,
  `transactionRef` VARCHAR(120) NULL,
  `notes` TEXT NULL,
  `providerPaymentId` VARCHAR(80) NULL,
  `receiptMediaId` VARCHAR(191) NULL,
  `createdById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `payments_reference_key` (`reference`),
  UNIQUE INDEX `payments_source_providerPaymentId_key` (`source`, `providerPaymentId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `payment_allocations` (
  `id` VARCHAR(191) NOT NULL,
  `paymentId` VARCHAR(191) NOT NULL,
  `orderId` VARCHAR(191) NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `payment_allocations_paymentId_orderId_key` (`paymentId`, `orderId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `cash_sessions` (
  `id` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `openedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `closedAt` DATETIME(3) NULL,
  `openingFloat` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `countedCash` DECIMAL(14,2) NULL,
  `expectedCash` DECIMAL(14,2) NULL,
  `variance` DECIMAL(14,2) NULL,
  `openedById` VARCHAR(191) NULL,
  `closedById` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `cash_movements` (
  `id` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `sessionId` VARCHAR(191) NULL,
  `paymentMethodId` VARCHAR(191) NULL,
  `direction` ENUM('IN', 'OUT') NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `referenceType` VARCHAR(40) NULL,
  `referenceId` VARCHAR(40) NULL,
  `notes` VARCHAR(400) NULL,
  `recordedById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `courier_consignments` (
  `id` VARCHAR(191) NOT NULL,
  `orderId` VARCHAR(191) NOT NULL,
  `provider` VARCHAR(40) NOT NULL DEFAULT 'steadfast',
  `consignmentId` VARCHAR(80) NULL,
  `trackingCode` VARCHAR(80) NULL,
  `invoiceRef` VARCHAR(80) NULL,
  `recipientName` VARCHAR(160) NULL,
  `recipientPhone` VARCHAR(40) NULL,
  `recipientAddress` VARCHAR(500) NULL,
  `codAmount` DECIMAL(14,2) NULL,
  `state` ENUM('PENDING_SUBMIT', 'SUBMITTING', 'SUBMITTED', 'NEEDS_REVIEW', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'PENDING_SUBMIT',
  `providerStatus` VARCHAR(80) NULL,
  `providerStatusRaw` JSON NULL,
  `providerStatusAt` DATETIME(3) NULL,
  `manualStatusOverride` VARCHAR(80) NULL,
  `manualOverrideReason` VARCHAR(400) NULL,
  `manualOverrideAt` DATETIME(3) NULL,
  `manualOverrideById` VARCHAR(191) NULL,
  `submittedAt` DATETIME(3) NULL,
  `lastSyncedAt` DATETIME(3) NULL,
  `deliveryCharge` DECIMAL(14,2) NULL,
  `codCharge` DECIMAL(14,2) NULL,
  `totalFee` DECIMAL(14,2) NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `courier_consignments_orderId_key` (`orderId`),
  UNIQUE INDEX `courier_consignments_provider_consignmentId_key` (`provider`, `consignmentId`),
  UNIQUE INDEX `courier_consignments_provider_trackingCode_key` (`provider`, `trackingCode`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `courier_submission_attempts` (
  `id` VARCHAR(191) NOT NULL,
  `consignmentId` VARCHAR(191) NOT NULL,
  `attemptNo` INT NOT NULL,
  `requestPayload` JSON NULL,
  `responsePayload` JSON NULL,
  `httpStatus` INT NULL,
  `success` TINYINT(1) NOT NULL DEFAULT false,
  `outcome` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  `errorMessage` VARCHAR(1000) NULL,
  `durationMs` INT NULL,
  `actorId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `courier_sync_logs` (
  `id` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(40) NOT NULL,
  `consignmentId` VARCHAR(191) NULL,
  `orderId` VARCHAR(191) NULL,
  `success` TINYINT(1) NOT NULL DEFAULT false,
  `message` VARCHAR(1000) NULL,
  `payload` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `courier_payments` (
  `id` VARCHAR(191) NOT NULL,
  `provider` VARCHAR(40) NOT NULL DEFAULT 'steadfast',
  `providerPaymentId` VARCHAR(80) NOT NULL,
  `paymentId` VARCHAR(191) NULL,
  `providerDate` DATETIME(3) NULL,
  `grossAmount` DECIMAL(14,2) NOT NULL,
  `codChargeTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `deliveryChargeTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `otherDeduction` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `netAmount` DECIMAL(14,2) NOT NULL,
  `unallocatedAmount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `status` ENUM('RECEIVED_FROM_PROVIDER', 'MATCHED', 'PARTIALLY_MATCHED', 'NEEDS_REVIEW', 'RECONCILED', 'REVERSED') NOT NULL DEFAULT 'RECEIVED_FROM_PROVIDER',
  `rawPayload` JSON NULL,
  `syncedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `reconciledAt` DATETIME(3) NULL,
  `reconciledById` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `courier_payments_paymentId_key` (`paymentId`),
  UNIQUE INDEX `courier_payments_provider_providerPaymentId_key` (`provider`, `providerPaymentId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `courier_payment_orders` (
  `id` VARCHAR(191) NOT NULL,
  `courierPaymentId` VARCHAR(191) NOT NULL,
  `consignmentId` VARCHAR(191) NULL,
  `orderId` VARCHAR(191) NULL,
  `providerOrderRef` VARCHAR(80) NULL,
  `trackingCode` VARCHAR(80) NULL,
  `invoice` VARCHAR(80) NULL,
  `collectedAmount` DECIMAL(14,2) NOT NULL,
  `codCharge` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `deliveryCharge` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `otherDeduction` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `netAmount` DECIMAL(14,2) NOT NULL,
  `matchedOrderId` VARCHAR(191) NULL,
  `matchStatus` VARCHAR(20) NOT NULL DEFAULT 'UNMATCHED',
  `matchNotes` VARCHAR(400) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `returns` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `orderId` VARCHAR(191) NOT NULL,
  `customerId` VARCHAR(191) NULL,
  `storeId` VARCHAR(191) NULL,
  `status` ENUM('REQUESTED', 'APPROVED', 'IN_TRANSIT', 'RECEIVED', 'INSPECTED', 'COMPLETED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'REQUESTED',
  `reason` VARCHAR(400) NOT NULL,
  `requestedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `approvedAt` DATETIME(3) NULL,
  `receivedAt` DATETIME(3) NULL,
  `inspectedAt` DATETIME(3) NULL,
  `completedAt` DATETIME(3) NULL,
  `refundableAmount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `restockAmount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `damagedAmount` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `refundTotal` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `approvedById` VARCHAR(191) NULL,
  `inspectedById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `returns_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `return_items` (
  `id` VARCHAR(191) NOT NULL,
  `returnId` VARCHAR(191) NOT NULL,
  `orderItemId` VARCHAR(191) NOT NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitRefund` DECIMAL(14,2) NOT NULL,
  `refundAmount` DECIMAL(14,2) NOT NULL,
  `inspectionResult` ENUM('PENDING', 'GOOD', 'DAMAGED', 'UNSALEABLE', 'MISSING') NOT NULL DEFAULT 'PENDING',
  `inspectionNotes` VARCHAR(400) NULL,
  `restockedQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `damagedQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0,
  `costBasisUnit` DECIMAL(14,4) NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `exchanges` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `orderId` VARCHAR(191) NOT NULL,
  `status` ENUM('REQUESTED', 'APPROVED', 'RECEIVED', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'REQUESTED',
  `reason` VARCHAR(400) NOT NULL,
  `exchangeCharge` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `chargeReason` VARCHAR(200) NULL,
  `priceDifference` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `completedAt` DATETIME(3) NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `exchanges_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `exchange_items` (
  `id` VARCHAR(191) NOT NULL,
  `exchangeId` VARCHAR(191) NOT NULL,
  `direction` ENUM('OUT', 'IN') NOT NULL,
  `orderItemId` VARCHAR(191) NULL,
  `variantId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `unitPrice` DECIMAL(14,2) NOT NULL,
  `lineTotal` DECIMAL(14,2) NOT NULL,
  `inspectionResult` ENUM('PENDING', 'GOOD', 'DAMAGED', 'UNSALEABLE', 'MISSING') NOT NULL DEFAULT 'PENDING',
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `refunds` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `orderId` VARCHAR(191) NOT NULL,
  `returnId` VARCHAR(191) NULL,
  `exchangeId` VARCHAR(191) NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `method` ENUM('CASH', 'BKASH', 'NAGAD', 'BANK_TRANSFER', 'STORE_CREDIT', 'MANUAL') NOT NULL DEFAULT 'CASH',
  `status` ENUM('PENDING', 'APPROVED', 'PAID', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
  `reason` VARCHAR(400) NULL,
  `isException` TINYINT(1) NOT NULL DEFAULT false,
  `exceptionReason` VARCHAR(400) NULL,
  `approvedById` VARCHAR(191) NULL,
  `paidAt` DATETIME(3) NULL,
  `transactionRef` VARCHAR(120) NULL,
  `accountCode` VARCHAR(20) NOT NULL DEFAULT '1010',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `refunds_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounts` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(20) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `type` ENUM('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE', 'CONTRA_ASSET', 'CONTRA_INCOME') NOT NULL,
  `normalBalance` ENUM('DEBIT', 'CREDIT') NOT NULL,
  `parentId` VARCHAR(191) NULL,
  `isSystem` TINYINT(1) NOT NULL DEFAULT false,
  `isGroup` TINYINT(1) NOT NULL DEFAULT false,
  `isActive` TINYINT(1) NOT NULL DEFAULT true,
  `description` VARCHAR(400) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `accounts_code_key` (`code`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `account_opening_balances` (
  `id` VARCHAR(191) NOT NULL,
  `accountId` VARCHAR(191) NOT NULL,
  `asOfDate` DATETIME(3) NOT NULL,
  `storeId` VARCHAR(191) NULL,
  `debit` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `credit` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `notes` VARCHAR(400) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `account_opening_balances_accountId_storeId_asOfDate_key` (`accountId`, `storeId`, `asOfDate`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `journal_entries` (
  `id` VARCHAR(191) NOT NULL,
  `entryNumber` VARCHAR(30) NOT NULL,
  `entryDate` DATETIME(3) NOT NULL,
  `periodId` VARCHAR(191) NULL,
  `source` ENUM('ORDER_DELIVERY', 'ORDER_CANCELLATION', 'PURCHASE_RECEIPT', 'SUPPLIER_PAYMENT', 'COURIER_SETTLEMENT', 'COURIER_CHARGE', 'SALES_RETURN', 'EXCHANGE', 'REFUND', 'EXPENSE', 'INVENTORY_ADJUSTMENT', 'STOCK_COUNT', 'TRANSFER', 'PAYROLL', 'MANUAL', 'OPENING_BALANCE', 'OWNER_INVESTMENT', 'OWNER_WITHDRAWAL', 'PRODUCTION', 'CASH_VARIANCE') NOT NULL,
  `sourceId` VARCHAR(60) NULL,
  `description` VARCHAR(400) NOT NULL,
  `storeId` VARCHAR(191) NULL,
  `orderId` VARCHAR(191) NULL,
  `purchaseId` VARCHAR(191) NULL,
  `returnId` VARCHAR(191) NULL,
  `refundId` VARCHAR(191) NULL,
  `expenseId` VARCHAR(191) NULL,
  `courierPaymentId` VARCHAR(191) NULL,
  `ownerMovementId` VARCHAR(191) NULL,
  `totalDebit` DECIMAL(14,2) NOT NULL,
  `totalCredit` DECIMAL(14,2) NOT NULL,
  `status` ENUM('DRAFT', 'POSTED', 'REVERSED') NOT NULL DEFAULT 'POSTED',
  `postedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `postedById` VARCHAR(191) NULL,
  `reversalOfId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `journal_entries_entryNumber_key` (`entryNumber`),
  UNIQUE INDEX `journal_entries_reversalOfId_key` (`reversalOfId`),
  UNIQUE INDEX `journal_entries_source_sourceId_key` (`source`, `sourceId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `journal_lines` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `journalEntryId` VARCHAR(191) NOT NULL,
  `accountId` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NULL,
  `debit` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `credit` DECIMAL(14,2) NOT NULL DEFAULT 0,
  `description` VARCHAR(400) NULL,
  `lineNo` INT NOT NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_periods` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(40) NOT NULL,
  `startDate` DATETIME(3) NOT NULL,
  `endDate` DATETIME(3) NOT NULL,
  `status` ENUM('OPEN', 'LOCKED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  `lockedAt` DATETIME(3) NULL,
  `lockedById` VARCHAR(191) NULL,
  `reopenedAt` DATETIME(3) NULL,
  `reopenedById` VARCHAR(191) NULL,
  `reopenReason` VARCHAR(400) NULL,
  `closedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `accounting_periods_name_key` (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `expenses` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `categoryId` VARCHAR(191) NULL,
  `storeId` VARCHAR(191) NULL,
  `supplierId` VARCHAR(191) NULL,
  `employeeId` VARCHAR(191) NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `expenseDate` DATETIME(3) NOT NULL,
  `paymentMethod` VARCHAR(40) NOT NULL DEFAULT 'CASH',
  `accountCode` VARCHAR(20) NOT NULL DEFAULT '1010',
  `description` VARCHAR(400) NOT NULL,
  `receiptMediaId` VARCHAR(191) NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'POSTED',
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdById` VARCHAR(191) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `expenses_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `owner_movements` (
  `id` VARCHAR(191) NOT NULL,
  `reference` VARCHAR(40) NOT NULL,
  `kind` ENUM('INVESTMENT', 'WITHDRAWAL') NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `storeId` VARCHAR(191) NULL,
  `accountCode` VARCHAR(20) NOT NULL DEFAULT '1010',
  `movementDate` DATETIME(3) NOT NULL,
  `reason` VARCHAR(400) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'POSTED',
  `createdById` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `owner_movements_reference_key` (`reference`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `audit_logs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `userId` VARCHAR(191) NULL,
  `userEmail` VARCHAR(191) NULL,
  `action` VARCHAR(80) NOT NULL,
  `entityType` VARCHAR(60) NOT NULL,
  `entityId` VARCHAR(60) NULL,
  `storeId` VARCHAR(191) NULL,
  `summary` VARCHAR(400) NOT NULL,
  `changes` JSON NULL,
  `metadata` JSON NULL,
  `ipAddress` VARCHAR(64) NULL,
  `userAgent` VARCHAR(400) NULL,
  `requestId` VARCHAR(60) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `notifications` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NULL,
  `roleCode` VARCHAR(60) NULL,
  `type` ENUM('INFO', 'SUCCESS', 'WARNING', 'ERROR', 'ACTION_REQUIRED') NOT NULL DEFAULT 'INFO',
  `title` VARCHAR(200) NOT NULL,
  `message` VARCHAR(1000) NULL,
  `link` VARCHAR(400) NULL,
  `orderId` VARCHAR(191) NULL,
  `isRead` TINYINT(1) NOT NULL DEFAULT false,
  `readAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `job_runs` (
  `id` VARCHAR(191) NOT NULL,
  `jobName` VARCHAR(80) NOT NULL,
  `status` ENUM('RUNNING', 'SUCCESS', 'PARTIAL', 'FAILED', 'SKIPPED') NOT NULL DEFAULT 'RUNNING',
  `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `finishedAt` DATETIME(3) NULL,
  `durationMs` INT NULL,
  `triggeredBy` VARCHAR(20) NOT NULL DEFAULT 'cron',
  `actorId` VARCHAR(191) NULL,
  `processed` INT NOT NULL DEFAULT 0,
  `succeeded` INT NOT NULL DEFAULT 0,
  `failed` INT NOT NULL DEFAULT 0,
  `summary` VARCHAR(1000) NULL,
  `details` JSON NULL,
  `errorMessage` VARCHAR(1000) NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `job_locks` (
  `name` VARCHAR(80) NOT NULL,
  `lockedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `lockedUntil` DATETIME(3) NOT NULL,
  `owner` VARCHAR(80) NULL,
  PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `idempotency_keys` (
  `key` VARCHAR(160) NOT NULL,
  `scope` VARCHAR(60) NOT NULL,
  `requestHash` VARCHAR(64) NULL,
  `responseRef` VARCHAR(80) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `expiresAt` DATETIME(3) NULL,
  PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `document_sequences` (
  `scope` VARCHAR(40) NOT NULL,
  `period` VARCHAR(20) NOT NULL,
  `lastValue` INT NOT NULL DEFAULT 0,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`scope`, `period`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- -------------------------------------------------------------------------------------
-- Indexes supporting foreign keys
-- -------------------------------------------------------------------------------------
CREATE INDEX `users_defaultStoreId_idx` ON `users` (`defaultStoreId`);
CREATE INDEX `role_permissions_roleId_idx` ON `role_permissions` (`roleId`);
CREATE INDEX `role_permissions_permissionId_idx` ON `role_permissions` (`permissionId`);
CREATE INDEX `user_roles_userId_idx` ON `user_roles` (`userId`);
CREATE INDEX `user_roles_roleId_idx` ON `user_roles` (`roleId`);
CREATE INDEX `sessions_userId_idx` ON `sessions` (`userId`);
CREATE INDEX `login_attempts_userId_idx` ON `login_attempts` (`userId`);
CREATE INDEX `store_access_userId_idx` ON `store_access` (`userId`);
CREATE INDEX `store_access_storeId_idx` ON `store_access` (`storeId`);
CREATE INDEX `employees_storeId_idx` ON `employees` (`storeId`);
CREATE INDEX `employee_payrolls_storeId_idx` ON `employee_payrolls` (`storeId`);
CREATE INDEX `categories_parentId_idx` ON `categories` (`parentId`);
CREATE INDEX `products_categoryId_idx` ON `products` (`categoryId`);
CREATE INDEX `products_brandId_idx` ON `products` (`brandId`);
CREATE INDEX `product_variants_productId_idx` ON `product_variants` (`productId`);
CREATE INDEX `product_variant_attributes_variantId_idx` ON `product_variant_attributes` (`variantId`);
CREATE INDEX `product_variant_attributes_attributeId_idx` ON `product_variant_attributes` (`attributeId`);
CREATE INDEX `product_images_productId_idx` ON `product_images` (`productId`);
CREATE INDEX `product_images_mediaFileId_idx` ON `product_images` (`mediaFileId`);
CREATE INDEX `inventory_balances_variantId_idx` ON `inventory_balances` (`variantId`);
CREATE INDEX `inventory_movements_storeId_idx` ON `inventory_movements` (`storeId`);
CREATE INDEX `inventory_movements_variantId_idx` ON `inventory_movements` (`variantId`);
CREATE INDEX `inventory_movements_orderId_idx` ON `inventory_movements` (`orderId`);
CREATE INDEX `inventory_movements_purchaseId_idx` ON `inventory_movements` (`purchaseId`);
CREATE INDEX `inventory_movements_transferId_idx` ON `inventory_movements` (`transferId`);
CREATE INDEX `inventory_movements_adjustmentId_idx` ON `inventory_movements` (`adjustmentId`);
CREATE INDEX `inventory_movements_returnId_idx` ON `inventory_movements` (`returnId`);
CREATE INDEX `inventory_movements_countLineId_idx` ON `inventory_movements` (`countLineId`);
CREATE INDEX `inventory_reservations_storeId_idx` ON `inventory_reservations` (`storeId`);
CREATE INDEX `inventory_reservations_variantId_idx` ON `inventory_reservations` (`variantId`);
CREATE INDEX `inventory_reservations_orderId_idx` ON `inventory_reservations` (`orderId`);
CREATE INDEX `inventory_reservations_orderItemId_idx` ON `inventory_reservations` (`orderItemId`);
CREATE INDEX `courier_held_stock_consignmentId_idx` ON `courier_held_stock` (`consignmentId`);
CREATE INDEX `stock_adjustments_storeId_idx` ON `stock_adjustments` (`storeId`);
CREATE INDEX `stock_adjustments_performedById_idx` ON `stock_adjustments` (`performedById`);
CREATE INDEX `stock_adjustment_items_adjustmentId_idx` ON `stock_adjustment_items` (`adjustmentId`);
CREATE INDEX `stock_adjustment_items_variantId_idx` ON `stock_adjustment_items` (`variantId`);
CREATE INDEX `store_transfers_fromStoreId_idx` ON `store_transfers` (`fromStoreId`);
CREATE INDEX `store_transfers_toStoreId_idx` ON `store_transfers` (`toStoreId`);
CREATE INDEX `store_transfer_items_transferId_idx` ON `store_transfer_items` (`transferId`);
CREATE INDEX `store_transfer_items_variantId_idx` ON `store_transfer_items` (`variantId`);
CREATE INDEX `stock_counts_storeId_idx` ON `stock_counts` (`storeId`);
CREATE INDEX `stock_count_items_countId_idx` ON `stock_count_items` (`countId`);
CREATE INDEX `stock_count_items_variantId_idx` ON `stock_count_items` (`variantId`);
CREATE INDEX `production_batches_storeId_idx` ON `production_batches` (`storeId`);
CREATE INDEX `production_batch_inputs_batchId_idx` ON `production_batch_inputs` (`batchId`);
CREATE INDEX `production_batch_outputs_batchId_idx` ON `production_batch_outputs` (`batchId`);
CREATE INDEX `production_batch_outputs_variantId_idx` ON `production_batch_outputs` (`variantId`);
CREATE INDEX `purchases_supplierId_idx` ON `purchases` (`supplierId`);
CREATE INDEX `purchases_storeId_idx` ON `purchases` (`storeId`);
CREATE INDEX `purchase_items_purchaseId_idx` ON `purchase_items` (`purchaseId`);
CREATE INDEX `purchase_items_variantId_idx` ON `purchase_items` (`variantId`);
CREATE INDEX `purchase_charges_purchaseId_idx` ON `purchase_charges` (`purchaseId`);
CREATE INDEX `purchase_receipts_purchaseId_idx` ON `purchase_receipts` (`purchaseId`);
CREATE INDEX `purchase_receipt_items_receiptId_idx` ON `purchase_receipt_items` (`receiptId`);
CREATE INDEX `purchase_receipt_items_purchaseItemId_idx` ON `purchase_receipt_items` (`purchaseItemId`);
CREATE INDEX `supplier_payments_supplierId_idx` ON `supplier_payments` (`supplierId`);
CREATE INDEX `supplier_payments_purchaseId_idx` ON `supplier_payments` (`purchaseId`);
CREATE INDEX `orders_storeId_idx` ON `orders` (`storeId`);
CREATE INDEX `orders_customerId_idx` ON `orders` (`customerId`);
CREATE INDEX `orders_salesChannelId_idx` ON `orders` (`salesChannelId`);
CREATE INDEX `orders_createdById_idx` ON `orders` (`createdById`);
CREATE INDEX `order_items_orderId_idx` ON `order_items` (`orderId`);
CREATE INDEX `order_items_variantId_idx` ON `order_items` (`variantId`);
CREATE INDEX `order_discounts_orderId_idx` ON `order_discounts` (`orderId`);
CREATE INDEX `order_status_history_orderId_idx` ON `order_status_history` (`orderId`);
CREATE INDEX `order_status_history_actorId_idx` ON `order_status_history` (`actorId`);
CREATE INDEX `payments_paymentMethodId_idx` ON `payments` (`paymentMethodId`);
CREATE INDEX `payment_allocations_orderId_idx` ON `payment_allocations` (`orderId`);
CREATE INDEX `cash_sessions_storeId_idx` ON `cash_sessions` (`storeId`);
CREATE INDEX `cash_movements_storeId_idx` ON `cash_movements` (`storeId`);
CREATE INDEX `cash_movements_sessionId_idx` ON `cash_movements` (`sessionId`);
CREATE INDEX `cash_movements_paymentMethodId_idx` ON `cash_movements` (`paymentMethodId`);
CREATE INDEX `cash_movements_recordedById_idx` ON `cash_movements` (`recordedById`);
CREATE INDEX `courier_submission_attempts_consignmentId_idx` ON `courier_submission_attempts` (`consignmentId`);
CREATE INDEX `courier_sync_logs_consignmentId_idx` ON `courier_sync_logs` (`consignmentId`);
CREATE INDEX `courier_payment_orders_courierPaymentId_idx` ON `courier_payment_orders` (`courierPaymentId`);
CREATE INDEX `courier_payment_orders_consignmentId_idx` ON `courier_payment_orders` (`consignmentId`);
CREATE INDEX `returns_orderId_idx` ON `returns` (`orderId`);
CREATE INDEX `returns_customerId_idx` ON `returns` (`customerId`);
CREATE INDEX `return_items_returnId_idx` ON `return_items` (`returnId`);
CREATE INDEX `return_items_orderItemId_idx` ON `return_items` (`orderItemId`);
CREATE INDEX `return_items_variantId_idx` ON `return_items` (`variantId`);
CREATE INDEX `exchanges_orderId_idx` ON `exchanges` (`orderId`);
CREATE INDEX `exchange_items_exchangeId_idx` ON `exchange_items` (`exchangeId`);
CREATE INDEX `exchange_items_orderItemId_idx` ON `exchange_items` (`orderItemId`);
CREATE INDEX `exchange_items_variantId_idx` ON `exchange_items` (`variantId`);
CREATE INDEX `refunds_orderId_idx` ON `refunds` (`orderId`);
CREATE INDEX `refunds_returnId_idx` ON `refunds` (`returnId`);
CREATE INDEX `refunds_exchangeId_idx` ON `refunds` (`exchangeId`);
CREATE INDEX `accounts_parentId_idx` ON `accounts` (`parentId`);
CREATE INDEX `journal_entries_periodId_idx` ON `journal_entries` (`periodId`);
CREATE INDEX `journal_entries_storeId_idx` ON `journal_entries` (`storeId`);
CREATE INDEX `journal_entries_orderId_idx` ON `journal_entries` (`orderId`);
CREATE INDEX `journal_entries_purchaseId_idx` ON `journal_entries` (`purchaseId`);
CREATE INDEX `journal_entries_returnId_idx` ON `journal_entries` (`returnId`);
CREATE INDEX `journal_entries_refundId_idx` ON `journal_entries` (`refundId`);
CREATE INDEX `journal_entries_expenseId_idx` ON `journal_entries` (`expenseId`);
CREATE INDEX `journal_entries_courierPaymentId_idx` ON `journal_entries` (`courierPaymentId`);
CREATE INDEX `journal_entries_ownerMovementId_idx` ON `journal_entries` (`ownerMovementId`);
CREATE INDEX `journal_entries_postedById_idx` ON `journal_entries` (`postedById`);
CREATE INDEX `journal_lines_journalEntryId_idx` ON `journal_lines` (`journalEntryId`);
CREATE INDEX `journal_lines_accountId_idx` ON `journal_lines` (`accountId`);
CREATE INDEX `expenses_categoryId_idx` ON `expenses` (`categoryId`);
CREATE INDEX `expenses_storeId_idx` ON `expenses` (`storeId`);
CREATE INDEX `expenses_supplierId_idx` ON `expenses` (`supplierId`);
CREATE INDEX `expenses_employeeId_idx` ON `expenses` (`employeeId`);
CREATE INDEX `owner_movements_storeId_idx` ON `owner_movements` (`storeId`);
CREATE INDEX `owner_movements_createdById_idx` ON `owner_movements` (`createdById`);
CREATE INDEX `audit_logs_userId_idx` ON `audit_logs` (`userId`);
CREATE INDEX `notifications_userId_idx` ON `notifications` (`userId`);
CREATE INDEX `notifications_orderId_idx` ON `notifications` (`orderId`);
CREATE INDEX `job_runs_actorId_idx` ON `job_runs` (`actorId`);

-- -------------------------------------------------------------------------------------
-- Foreign keys
-- -------------------------------------------------------------------------------------
ALTER TABLE `users` ADD CONSTRAINT `users_defaultStoreId_fkey` FOREIGN KEY (`defaultStoreId`) REFERENCES `stores` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `role_permissions` ADD CONSTRAINT `role_permissions_permissionId_fkey` FOREIGN KEY (`permissionId`) REFERENCES `permissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `user_roles` ADD CONSTRAINT `user_roles_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `login_attempts` ADD CONSTRAINT `login_attempts_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `store_access` ADD CONSTRAINT `store_access_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `store_access` ADD CONSTRAINT `store_access_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `employees` ADD CONSTRAINT `employees_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `employees` ADD CONSTRAINT `employees_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `employee_payrolls` ADD CONSTRAINT `employee_payrolls_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `employee_payrolls` ADD CONSTRAINT `employee_payrolls_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `categories` ADD CONSTRAINT `categories_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `categories` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `products` ADD CONSTRAINT `products_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `categories` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `products` ADD CONSTRAINT `products_brandId_fkey` FOREIGN KEY (`brandId`) REFERENCES `brands` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `product_variants` ADD CONSTRAINT `product_variants_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `product_variant_attributes` ADD CONSTRAINT `product_variant_attributes_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `product_variant_attributes` ADD CONSTRAINT `product_variant_attributes_attributeId_fkey` FOREIGN KEY (`attributeId`) REFERENCES `attributes` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `product_images` ADD CONSTRAINT `product_images_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `products` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `product_images` ADD CONSTRAINT `product_images_mediaFileId_fkey` FOREIGN KEY (`mediaFileId`) REFERENCES `media_files` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `inventory_balances` ADD CONSTRAINT `inventory_balances_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `inventory_balances` ADD CONSTRAINT `inventory_balances_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `purchases` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_transferId_fkey` FOREIGN KEY (`transferId`) REFERENCES `store_transfers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_adjustmentId_fkey` FOREIGN KEY (`adjustmentId`) REFERENCES `stock_adjustments` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `returns` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `inventory_movements` ADD CONSTRAINT `inventory_movements_countLineId_fkey` FOREIGN KEY (`countLineId`) REFERENCES `stock_count_items` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `inventory_reservations` ADD CONSTRAINT `inventory_reservations_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `inventory_reservations` ADD CONSTRAINT `inventory_reservations_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `inventory_reservations` ADD CONSTRAINT `inventory_reservations_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `inventory_reservations` ADD CONSTRAINT `inventory_reservations_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `order_items` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `courier_held_stock` ADD CONSTRAINT `courier_held_stock_consignmentId_fkey` FOREIGN KEY (`consignmentId`) REFERENCES `courier_consignments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `stock_adjustments` ADD CONSTRAINT `stock_adjustments_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `stock_adjustments` ADD CONSTRAINT `stock_adjustments_performedById_fkey` FOREIGN KEY (`performedById`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `stock_adjustment_items` ADD CONSTRAINT `stock_adjustment_items_adjustmentId_fkey` FOREIGN KEY (`adjustmentId`) REFERENCES `stock_adjustments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `stock_adjustment_items` ADD CONSTRAINT `stock_adjustment_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `store_transfers` ADD CONSTRAINT `store_transfers_fromStoreId_fkey` FOREIGN KEY (`fromStoreId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `store_transfers` ADD CONSTRAINT `store_transfers_toStoreId_fkey` FOREIGN KEY (`toStoreId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `store_transfer_items` ADD CONSTRAINT `store_transfer_items_transferId_fkey` FOREIGN KEY (`transferId`) REFERENCES `store_transfers` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `store_transfer_items` ADD CONSTRAINT `store_transfer_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `stock_counts` ADD CONSTRAINT `stock_counts_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `stock_count_items` ADD CONSTRAINT `stock_count_items_countId_fkey` FOREIGN KEY (`countId`) REFERENCES `stock_counts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `stock_count_items` ADD CONSTRAINT `stock_count_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `production_batches` ADD CONSTRAINT `production_batches_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `production_batch_inputs` ADD CONSTRAINT `production_batch_inputs_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `production_batches` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `production_batch_outputs` ADD CONSTRAINT `production_batch_outputs_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `production_batches` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `production_batch_outputs` ADD CONSTRAINT `production_batch_outputs_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `purchases` ADD CONSTRAINT `purchases_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `purchases` ADD CONSTRAINT `purchases_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `purchase_items` ADD CONSTRAINT `purchase_items_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `purchases` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `purchase_items` ADD CONSTRAINT `purchase_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `purchase_charges` ADD CONSTRAINT `purchase_charges_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `purchases` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `purchase_receipts` ADD CONSTRAINT `purchase_receipts_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `purchases` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `purchase_receipt_items` ADD CONSTRAINT `purchase_receipt_items_receiptId_fkey` FOREIGN KEY (`receiptId`) REFERENCES `purchase_receipts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `purchase_receipt_items` ADD CONSTRAINT `purchase_receipt_items_purchaseItemId_fkey` FOREIGN KEY (`purchaseItemId`) REFERENCES `purchase_items` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `supplier_payments` ADD CONSTRAINT `supplier_payments_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `supplier_payments` ADD CONSTRAINT `supplier_payments_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `purchases` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `orders` ADD CONSTRAINT `orders_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `orders` ADD CONSTRAINT `orders_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `orders` ADD CONSTRAINT `orders_salesChannelId_fkey` FOREIGN KEY (`salesChannelId`) REFERENCES `sales_channels` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `orders` ADD CONSTRAINT `orders_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `order_items` ADD CONSTRAINT `order_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `order_discounts` ADD CONSTRAINT `order_discounts_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `order_status_history` ADD CONSTRAINT `order_status_history_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `payments` ADD CONSTRAINT `payments_paymentMethodId_fkey` FOREIGN KEY (`paymentMethodId`) REFERENCES `payment_methods` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `payment_allocations` ADD CONSTRAINT `payment_allocations_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `payments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `payment_allocations` ADD CONSTRAINT `payment_allocations_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `cash_sessions` ADD CONSTRAINT `cash_sessions_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `cash_movements` ADD CONSTRAINT `cash_movements_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `cash_movements` ADD CONSTRAINT `cash_movements_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `cash_sessions` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `cash_movements` ADD CONSTRAINT `cash_movements_paymentMethodId_fkey` FOREIGN KEY (`paymentMethodId`) REFERENCES `payment_methods` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `cash_movements` ADD CONSTRAINT `cash_movements_recordedById_fkey` FOREIGN KEY (`recordedById`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `courier_consignments` ADD CONSTRAINT `courier_consignments_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `courier_submission_attempts` ADD CONSTRAINT `courier_submission_attempts_consignmentId_fkey` FOREIGN KEY (`consignmentId`) REFERENCES `courier_consignments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `courier_sync_logs` ADD CONSTRAINT `courier_sync_logs_consignmentId_fkey` FOREIGN KEY (`consignmentId`) REFERENCES `courier_consignments` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `courier_payments` ADD CONSTRAINT `courier_payments_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `payments` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `courier_payment_orders` ADD CONSTRAINT `courier_payment_orders_courierPaymentId_fkey` FOREIGN KEY (`courierPaymentId`) REFERENCES `courier_payments` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `courier_payment_orders` ADD CONSTRAINT `courier_payment_orders_consignmentId_fkey` FOREIGN KEY (`consignmentId`) REFERENCES `courier_consignments` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `returns` ADD CONSTRAINT `returns_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `returns` ADD CONSTRAINT `returns_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `return_items` ADD CONSTRAINT `return_items_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `returns` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `return_items` ADD CONSTRAINT `return_items_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `order_items` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `return_items` ADD CONSTRAINT `return_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `exchanges` ADD CONSTRAINT `exchanges_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `exchange_items` ADD CONSTRAINT `exchange_items_exchangeId_fkey` FOREIGN KEY (`exchangeId`) REFERENCES `exchanges` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `exchange_items` ADD CONSTRAINT `exchange_items_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `order_items` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `exchange_items` ADD CONSTRAINT `exchange_items_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `product_variants` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `refunds` ADD CONSTRAINT `refunds_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `refunds` ADD CONSTRAINT `refunds_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `returns` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `refunds` ADD CONSTRAINT `refunds_exchangeId_fkey` FOREIGN KEY (`exchangeId`) REFERENCES `exchanges` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `accounts` ADD CONSTRAINT `accounts_parentId_fkey` FOREIGN KEY (`parentId`) REFERENCES `accounts` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `account_opening_balances` ADD CONSTRAINT `account_opening_balances_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `accounts` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_periodId_fkey` FOREIGN KEY (`periodId`) REFERENCES `accounting_periods` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `purchases` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `returns` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_refundId_fkey` FOREIGN KEY (`refundId`) REFERENCES `refunds` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_expenseId_fkey` FOREIGN KEY (`expenseId`) REFERENCES `expenses` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_courierPaymentId_fkey` FOREIGN KEY (`courierPaymentId`) REFERENCES `courier_payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_ownerMovementId_fkey` FOREIGN KEY (`ownerMovementId`) REFERENCES `owner_movements` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_postedById_fkey` FOREIGN KEY (`postedById`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `journal_entries` ADD CONSTRAINT `journal_entries_reversalOfId_fkey` FOREIGN KEY (`reversalOfId`) REFERENCES `journal_entries` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `journal_lines` ADD CONSTRAINT `journal_lines_journalEntryId_fkey` FOREIGN KEY (`journalEntryId`) REFERENCES `journal_entries` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `journal_lines` ADD CONSTRAINT `journal_lines_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `accounts` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `expense_categories` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `suppliers` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `expenses` ADD CONSTRAINT `expenses_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `employees` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `owner_movements` ADD CONSTRAINT `owner_movements_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `owner_movements` ADD CONSTRAINT `owner_movements_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `audit_logs` ADD CONSTRAINT `audit_logs_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `notifications` ADD CONSTRAINT `notifications_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `job_runs` ADD CONSTRAINT `job_runs_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
