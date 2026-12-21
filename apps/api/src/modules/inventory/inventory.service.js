import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {
  calculateAvailableToPromise,
  calculateInventoryPosition,
  determineStockStatus,
} from '@supplysense/utils';
import {
  InventoryBalance,
  InventoryMovement,
  Product,
  PurchaseOrder,
  Warehouse,
} from '../../database/models/index.js';
import { withTransaction } from '../../database/connection.js';
import { recordAuditLog } from '../../services/audit.service.js';
import {
  createNotificationWithMeta,
  queueAlertEmail,
  resolveNotificationByKey,
} from '../../services/notification.service.js';
import { badRequest, conflict, notFound } from '../../utils/AppError.js';

/**
 * Aggregates confirmed incoming stock per `${warehouseId}:${productId}` from open POs.
 */
export async function getIncomingStockMap(organizationId, session = null) {
  const query = PurchaseOrder.aggregate([
    {
      $match: {
        organizationId: new mongoose.Types.ObjectId(organizationId),
        status: { $in: ['confirmed', 'partially_received'] },
      },
    },
    { $unwind: '$lineItems' },
    {
      $match: {
        'lineItems.productId': { $ne: null },
      },
    },
    {
      $project: {
        warehouseId: 1,
        productId: '$lineItems.productId',
        remaining: {
          $max: [0, { $subtract: ['$lineItems.quantity', { $ifNull: ['$lineItems.receivedQuantity', 0] }] }],
        },
      },
    },
    {
      $group: {
        _id: { warehouseId: '$warehouseId', productId: '$productId' },
        incomingQuantity: { $sum: '$remaining' },
      },
    },
  ]);

  if (session) query.session(session);
  const rows = await query;

  const map = new Map();
  for (const row of rows) {
    const key = `${row._id.warehouseId}:${row._id.productId}`;
    map.set(key, row.incomingQuantity);
  }
  return map;
}

/**
 * Applies a stock delta inside an existing Mongoose session (used by movements & deliveries).
 */
export async function applyStockMovementInSession(
  {
    organizationId,
    warehouseId,
    productId,
    movementType,
    quantity,
    referenceType = 'manual',
    referenceId = '',
    idempotencyKey,
    notes = '',
    createdByUserId = null,
    occurredAt = new Date(),
    correlationId = '',
  },
  session,
) {
  const key = idempotencyKey || `mv-${crypto.randomUUID()}`;

  const existingMovement = await InventoryMovement.findOne({
    organizationId,
    idempotencyKey: key,
  })
    .session(session)
    .lean();

  if (existingMovement) {
    return { movement: existingMovement, duplicate: true, balance: null };
  }

  const [product, warehouse] = await Promise.all([
    Product.findOne({ _id: productId, organizationId }).session(session).lean(),
    Warehouse.findOne({ _id: warehouseId, organizationId }).session(session).lean(),
  ]);

  if (!product) throw notFound('Product not found in organization');
  if (product.status === 'archived') {
    throw badRequest(`Cannot record stock movement for archived product ${product.sku}`, 'PRODUCT_ARCHIVED');
  }
  if (!warehouse) throw notFound('Warehouse not found in organization');
  if (warehouse.status === 'archived') {
    throw badRequest(`Cannot record stock movement for archived warehouse ${warehouse.code}`, 'WAREHOUSE_ARCHIVED');
  }

  let balance = await InventoryBalance.findOne({
    organizationId,
    warehouseId,
    productId,
  }).session(session);

  if (!balance) {
    const [created] = await InventoryBalance.create(
      [
        {
          organizationId,
          warehouseId,
          productId,
          onHandQuantity: 0,
          reservedQuantity: 0,
          reorderPoint: product.defaultReorderPoint > 0 ? product.defaultReorderPoint : null,
          safetyStock: product.defaultSafetyStock > 0 ? product.defaultSafetyStock : null,
          maxStockLevel: product.defaultMaxStock ?? null,
        },
      ],
      { session },
    );
    balance = created;
  }

  let nextOnHand = balance.onHandQuantity;
  let nextReserved = balance.reservedQuantity;
  const qty = Number(quantity);

  switch (movementType) {
    case 'receipt':
    case 'adjustment_in':
    case 'transfer_in':
      nextOnHand += qty;
      break;
    case 'issue':
    case 'adjustment_out':
    case 'transfer_out':
      if (nextOnHand < qty) {
        throw badRequest(
          `Insufficient on-hand stock for ${product.sku} (available: ${nextOnHand}, requested: ${qty})`,
          'INSUFFICIENT_STOCK',
        );
      }
      nextOnHand -= qty;
      break;
    case 'reserve':
      if (nextOnHand - nextReserved < qty) {
        throw badRequest(
          `Insufficient unreserved stock for ${product.sku} to reserve ${qty}`,
          'INSUFFICIENT_AVAILABLE_STOCK',
        );
      }
      nextReserved += qty;
      break;
    case 'release':
      if (nextReserved < qty) {
        throw badRequest(
          `Cannot release ${qty}; only ${nextReserved} units are reserved for ${product.sku}`,
          'INVALID_RELEASE_QUANTITY',
        );
      }
      nextReserved -= qty;
      break;
    default:
      throw badRequest(`Unsupported movement type: ${movementType}`, 'INVALID_MOVEMENT_TYPE');
  }

  balance.onHandQuantity = Number(nextOnHand.toFixed(4));
  balance.reservedQuantity = Number(nextReserved.toFixed(4));
  await balance.save({ session });

  const [movement] = await InventoryMovement.create(
    [
      {
        organizationId,
        warehouseId,
        productId,
        movementType,
        quantity: qty,
        resultingOnHand: balance.onHandQuantity,
        resultingReserved: balance.reservedQuantity,
        referenceType,
        referenceId,
        idempotencyKey: key,
        notes,
        createdByUserId,
        occurredAt: new Date(occurredAt),
      },
    ],
    { session },
  );

  // Evaluate stock alert notification using current balance (incoming checked at read time / low-stock trigger)
  const incomingMap = await getIncomingStockMap(organizationId, session);
  const incomingQuantity = incomingMap.get(`${warehouseId}:${productId}`) || 0;
  const inventoryPosition = calculateInventoryPosition({
    onHandQuantity: balance.onHandQuantity,
    incomingQuantity,
    reservedQuantity: balance.reservedQuantity,
  });
  const effectiveReorderPoint = balance.reorderPoint ?? product.defaultReorderPoint ?? 0;
  const effectiveSafetyStock = balance.safetyStock ?? product.defaultSafetyStock ?? 0;
  const status = determineStockStatus({
    onHandQuantity: balance.onHandQuantity,
    inventoryPosition,
    reorderPoint: effectiveReorderPoint,
    safetyStock: effectiveSafetyStock,
    maxStockLevel: balance.maxStockLevel ?? product.defaultMaxStock ?? null,
  });

  const dedupeKey = `stock_alert:${warehouseId}:${productId}`;
  let pendingEmailAlert = null;
  if (status === 'out_of_stock' || status === 'critical' || status === 'low') {
    const typeMap = {
      out_of_stock: 'out_of_stock',
      critical: 'critical_stock',
      low: 'low_stock',
    };
    const alertPayload = {
      organizationId,
      type: typeMap[status],
      severity: status === 'low' ? 'warning' : 'critical',
      title: `${status.replaceAll('_', ' ').toUpperCase()}: ${product.sku}`,
      message: `${product.canonicalName} at ${warehouse.name} has position ${inventoryPosition} (on-hand ${balance.onHandQuantity}, reorder point ${effectiveReorderPoint}).`,
      link: `/inventory?sku=${encodeURIComponent(product.sku)}`,
      dedupeKey,
    };
    const { created } = await createNotificationWithMeta(alertPayload, session);
    if (created) {
      pendingEmailAlert = { ...alertPayload, correlationId };
    }
  } else {
    await resolveNotificationByKey(organizationId, dedupeKey, session);
  }

  await recordAuditLog(
    {
      organizationId,
      userId: createdByUserId,
      entityType: 'inventory_movement',
      entityId: String(movement._id),
      action: `movement_${movementType}`,
      afterState: {
        sku: product.sku,
        warehouse: warehouse.code,
        quantity: qty,
        onHand: balance.onHandQuantity,
        reserved: balance.reservedQuantity,
      },
      correlationId,
    },
    session,
  );

  return {
    duplicate: false,
    movement: movement.toObject(),
    balance: {
      ...balance.toObject(),
      incomingQuantity,
      inventoryPosition,
      availableToPromise: calculateAvailableToPromise({
        onHandQuantity: balance.onHandQuantity,
        reservedQuantity: balance.reservedQuantity,
      }),
      stockStatus: status,
    },
    ...(pendingEmailAlert ? { pendingEmailAlert } : {}),
  };
}

/**
 * Executes a single inventory movement in its own MongoDB replica-set transaction,
 * then queues any newly created stock alert email AFTER commit (never on rollback).
 */
export async function recordInventoryMovement(payload) {
  try {
    const result = await withTransaction((session) => applyStockMovementInSession(payload, session));
    if (result.pendingEmailAlert) {
      await queueAlertEmail(result.pendingEmailAlert);
    }
    const { pendingEmailAlert: _ignored, ...publicResult } = result;
    return publicResult;
  } catch (err) {
    if (err?.code === 11000) {
      if (err?.keyPattern?.idempotencyKey) {
        throw conflict('Duplicate idempotency key for inventory movement', 'DUPLICATE_MOVEMENT');
      }
      throw conflict('Concurrent inventory balance conflict — please retry the request', 'INVENTORY_CONFLICT');
    }
    throw err;
  }
}

/**
 * Enriches inventory balance documents with incoming stock, position, ATP, and status.
 */
export function enrichBalances(balances, incomingMap, defaultCurrency = 'INR') {
  return balances.map((b) => {
    const product = b.productId && typeof b.productId === 'object' ? b.productId : null;
    const warehouse = b.warehouseId && typeof b.warehouseId === 'object' ? b.warehouseId : null;
    const prodId = product ? String(product._id) : String(b.productId);
    const whId = warehouse ? String(warehouse._id) : String(b.warehouseId);
    const incomingQuantity = incomingMap.get(`${whId}:${prodId}`) || 0;
    const reorderPoint = b.reorderPoint ?? product?.defaultReorderPoint ?? 0;
    const safetyStock = b.safetyStock ?? product?.defaultSafetyStock ?? 0;
    const maxStockLevel = b.maxStockLevel ?? product?.defaultMaxStock ?? null;
    const inventoryPosition = calculateInventoryPosition({
      onHandQuantity: b.onHandQuantity,
      incomingQuantity,
      reservedQuantity: b.reservedQuantity,
    });
    const availableToPromise = calculateAvailableToPromise({
      onHandQuantity: b.onHandQuantity,
      reservedQuantity: b.reservedQuantity,
    });
    const stockStatus = determineStockStatus({
      onHandQuantity: b.onHandQuantity,
      inventoryPosition,
      reorderPoint,
      safetyStock,
      maxStockLevel,
    });
    const estimatedValueMinor = Math.round(b.onHandQuantity * (product?.standardCostMinor || 0));
    const currency = product?.currency || defaultCurrency;

    return {
      id: String(b._id),
      warehouseId: whId,
      productId: prodId,
      product: product ? { ...product, id: prodId } : null,
      warehouse: warehouse ? { ...warehouse, id: whId } : null,
      onHandQuantity: b.onHandQuantity,
      reservedQuantity: b.reservedQuantity,
      incomingQuantity,
      inventoryPosition,
      availableToPromise,
      reorderPoint,
      safetyStock,
      maxStockLevel,
      stockStatus,
      currency,
      estimatedValueMinor,
      updatedAt: b.updatedAt,
    };
  });
}
