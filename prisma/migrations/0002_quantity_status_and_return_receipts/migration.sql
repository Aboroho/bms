-- Quantity-aware order line statuses, order-linked exchanges, and physical return receipts.
-- Existing orders are backfilled with one inherited portion per line; no historical order or
-- line item is rewritten.

ALTER TABLE `inventory_balances`
  ADD COLUMN `quantityNonSellable` DECIMAL(12,3) NOT NULL DEFAULT 0 AFTER `quantityDamaged`;

ALTER TABLE `inventory_movements`
  MODIFY `fromBin` ENUM('ON_HAND','RESERVED','IN_TRANSIT','DAMAGED','NON_SELLABLE','AWAITING_INSPECTION','HELD_BY_COURIER') NULL DEFAULT 'ON_HAND',
  MODIFY `toBin` ENUM('ON_HAND','RESERVED','IN_TRANSIT','DAMAGED','NON_SELLABLE','AWAITING_INSPECTION','HELD_BY_COURIER') NULL DEFAULT 'ON_HAND';

ALTER TABLE `orders`
  MODIFY `orderType` ENUM('ONLINE','IN_STORE','PREORDER','EXCHANGE') NOT NULL DEFAULT 'ONLINE';
ALTER TABLE `orders`
  MODIFY `status` ENUM('DRAFT','PENDING','ON_HOLD','CONFIRMED','PENDING_DISPATCH','DISPATCHED','DELIVERED','PARTIALLY_DELIVERED','RETURN_REQUESTED','RETURNED','CANCELLED') NOT NULL DEFAULT 'PENDING';
ALTER TABLE `orders`
  ADD COLUMN `referenceOrderId` VARCHAR(191) NULL AFTER `orderType`;
ALTER TABLE `orders`
  ADD COLUMN `expectedCod` DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER `grandTotal`;
ALTER TABLE `orders`
  ADD COLUMN `actualCodCollected` DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER `expectedCod`;
ALTER TABLE `orders`
  ADD INDEX `orders_referenceOrderId_idx` (`referenceOrderId`);

UPDATE `orders` SET `expectedCod` = `grandTotal` WHERE `orderType` = 'ONLINE';

CREATE TABLE `order_item_status_portions` (
  `id` VARCHAR(191) NOT NULL,
  `orderItemId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `status` ENUM('DRAFT','PENDING','ON_HOLD','CONFIRMED','PENDING_DISPATCH','DISPATCHED','DELIVERED','PARTIALLY_DELIVERED','RETURN_PROCESSING','RETURNED','DAMAGED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `statusSource` ENUM('INHERITED','MANUAL') NOT NULL DEFAULT 'INHERITED',
  `disposition` ENUM('SELLABLE','DAMAGED','NON_SELLABLE') NULL,
  `restoreStatus` ENUM('DRAFT','PENDING','ON_HOLD','CONFIRMED','PENDING_DISPATCH','DISPATCHED','DELIVERED','PARTIALLY_DELIVERED','RETURN_PROCESSING','RETURNED','DAMAGED','CANCELLED') NULL,
  `restoreStatusSource` ENUM('INHERITED','MANUAL') NULL,
  `returnId` VARCHAR(191) NULL,
  `reason` VARCHAR(400) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `order_item_status_portions_orderItemId_status_idx` (`orderItemId`,`status`),
  INDEX `order_item_status_portions_returnId_idx` (`returnId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `order_item_status_history` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `orderId` VARCHAR(191) NOT NULL,
  `orderItemId` VARCHAR(191) NOT NULL,
  `portionId` VARCHAR(191) NULL,
  `fromStatus` ENUM('DRAFT','PENDING','ON_HOLD','CONFIRMED','PENDING_DISPATCH','DISPATCHED','DELIVERED','PARTIALLY_DELIVERED','RETURN_PROCESSING','RETURNED','DAMAGED','CANCELLED') NULL,
  `toStatus` ENUM('DRAFT','PENDING','ON_HOLD','CONFIRMED','PENDING_DISPATCH','DISPATCHED','DELIVERED','PARTIALLY_DELIVERED','RETURN_PROCESSING','RETURNED','DAMAGED','CANCELLED') NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `source` ENUM('INHERITED','MANUAL') NOT NULL DEFAULT 'INHERITED',
  `reason` VARCHAR(400) NULL,
  `reference` VARCHAR(120) NULL,
  `actorId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `order_item_status_history_orderItemId_createdAt_idx` (`orderItemId`,`createdAt`),
  INDEX `order_item_status_history_orderId_createdAt_idx` (`orderId`,`createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `order_item_status_portions`
  (`id`,`orderItemId`,`quantity`,`status`,`statusSource`,`reason`,`createdAt`,`updatedAt`)
SELECT UUID(), `oi`.`id`, `oi`.`quantity`,
  CASE `o`.`status`
    WHEN 'RETURN_REQUESTED' THEN 'DELIVERED'
    WHEN 'RETURNED' THEN 'RETURNED'
    ELSE `o`.`status`
  END,
  'INHERITED', 'Backfilled from existing order status', `oi`.`createdAt`, `oi`.`createdAt`
FROM `order_items` `oi`
JOIN `orders` `o` ON `o`.`id` = `oi`.`orderId`;

ALTER TABLE `order_item_status_portions`
  ADD CONSTRAINT `order_item_status_portions_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `order_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `order_item_status_portions`
  ADD CONSTRAINT `order_item_status_portions_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `returns`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `order_item_status_history`
  ADD CONSTRAINT `order_item_status_history_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `order_item_status_history`
  ADD CONSTRAINT `order_item_status_history_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `order_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `order_item_status_history`
  ADD CONSTRAINT `order_item_status_history_portionId_fkey` FOREIGN KEY (`portionId`) REFERENCES `order_item_status_portions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `order_item_status_history`
  ADD CONSTRAINT `order_item_status_history_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `orders`
  ADD CONSTRAINT `orders_referenceOrderId_fkey` FOREIGN KEY (`referenceOrderId`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `returns`
  ADD COLUMN `requestKey` VARCHAR(80) NULL AFTER `reference`;
ALTER TABLE `returns`
  ADD COLUMN `exchangeOrderId` VARCHAR(191) NULL AFTER `requestKey`;
ALTER TABLE `returns`
  ADD UNIQUE INDEX `returns_requestKey_key` (`requestKey`);
ALTER TABLE `returns`
  ADD UNIQUE INDEX `returns_exchangeOrderId_key` (`exchangeOrderId`);
ALTER TABLE `returns`
  ADD CONSTRAINT `returns_exchangeOrderId_fkey` FOREIGN KEY (`exchangeOrderId`) REFERENCES `orders`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `refunds`
  ADD COLUMN `requestKey` VARCHAR(80) NULL AFTER `reference`;
ALTER TABLE `refunds`
  ADD COLUMN `payableAmount` DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER `amount`;
ALTER TABLE `refunds`
  ADD UNIQUE INDEX `refunds_requestKey_key` (`requestKey`);

ALTER TABLE `return_items`
  ADD COLUMN `nonSellableQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0 AFTER `damagedQuantity`;
ALTER TABLE `return_items`
  ADD COLUMN `physicallyReceivedQuantity` DECIMAL(12,3) NOT NULL DEFAULT 0 AFTER `nonSellableQuantity`;
ALTER TABLE `return_items`
  ADD COLUMN `statusPortionId` VARCHAR(191) NULL AFTER `physicallyReceivedQuantity`;
ALTER TABLE `return_items`
  ADD INDEX `return_items_statusPortionId_idx` (`statusPortionId`);

CREATE TABLE `return_receipts` (
  `id` VARCHAR(191) NOT NULL,
  `idempotencyKey` VARCHAR(80) NULL,
  `returnId` VARCHAR(191) NOT NULL,
  `storeId` VARCHAR(191) NOT NULL,
  `receivedById` VARCHAR(191) NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `return_receipts_idempotencyKey_key` (`idempotencyKey`),
  INDEX `return_receipts_returnId_createdAt_idx` (`returnId`,`createdAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `return_receipt_items` (
  `id` VARCHAR(191) NOT NULL,
  `receiptId` VARCHAR(191) NOT NULL,
  `returnItemId` VARCHAR(191) NOT NULL,
  `quantity` DECIMAL(12,3) NOT NULL,
  `disposition` ENUM('SELLABLE','DAMAGED','NON_SELLABLE') NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `return_receipt_items_returnItemId_idx` (`returnItemId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `return_items`
  ADD CONSTRAINT `return_items_statusPortionId_fkey` FOREIGN KEY (`statusPortionId`) REFERENCES `order_item_status_portions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `return_receipts`
  ADD CONSTRAINT `return_receipts_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `returns`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `return_receipts`
  ADD CONSTRAINT `return_receipts_storeId_fkey` FOREIGN KEY (`storeId`) REFERENCES `stores`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `return_receipts`
  ADD CONSTRAINT `return_receipts_receivedById_fkey` FOREIGN KEY (`receivedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `return_receipt_items`
  ADD CONSTRAINT `return_receipt_items_receiptId_fkey` FOREIGN KEY (`receiptId`) REFERENCES `return_receipts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `return_receipt_items`
  ADD CONSTRAINT `return_receipt_items_returnItemId_fkey` FOREIGN KEY (`returnItemId`) REFERENCES `return_items`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
