/**
 * Inventory position formula per PRD Section 5.5.2:
 * Inventory Position = On-hand Stock + Confirmed Incoming Stock - Reserved Stock
 * @param {object} params
 * @param {number} [params.onHandQuantity=0]
 * @param {number} [params.incomingQuantity=0]
 * @param {number} [params.reservedQuantity=0]
 * @returns {number}
 */
export function calculateInventoryPosition({
  onHandQuantity = 0,
  incomingQuantity = 0,
  reservedQuantity = 0,
}) {
  return Number((Number(onHandQuantity) + Number(incomingQuantity) - Number(reservedQuantity)).toFixed(4));
}

/**
 * Available-to-promise stock (physical stock not reserved).
 * @param {object} params
 * @param {number} [params.onHandQuantity=0]
 * @param {number} [params.reservedQuantity=0]
 * @returns {number}
 */
export function calculateAvailableToPromise({ onHandQuantity = 0, reservedQuantity = 0 }) {
  return Math.max(0, Number((Number(onHandQuantity) - Number(reservedQuantity)).toFixed(4)));
}

/**
 * Classifies stock health status based on inventory position and configured thresholds.
 * @param {object} params
 * @param {number} params.onHandQuantity
 * @param {number} params.inventoryPosition
 * @param {number} [params.reorderPoint=0]
 * @param {number} [params.safetyStock=0]
 * @param {number|null} [params.maxStockLevel=null]
 * @returns {'out_of_stock'|'critical'|'low'|'approaching_reorder'|'overstock'|'healthy'}
 */
export function determineStockStatus({
  onHandQuantity,
  inventoryPosition,
  reorderPoint = 0,
  safetyStock = 0,
  maxStockLevel = null,
}) {
  if (onHandQuantity <= 0) return 'out_of_stock';
  if (safetyStock > 0 && inventoryPosition <= safetyStock) return 'critical';
  if (reorderPoint > 0 && inventoryPosition <= reorderPoint) return 'low';
  if (reorderPoint > 0 && inventoryPosition <= Math.ceil(reorderPoint * 1.2)) {
    return 'approaching_reorder';
  }
  if (maxStockLevel !== null && maxStockLevel > 0 && inventoryPosition > maxStockLevel) {
    return 'overstock';
  }
  return 'healthy';
}

/**
 * Deterministic reorder-point calculation (PRD Section 5.9.2).
 * Reorder Point = Expected Lead-Time Demand + Safety Stock
 * @param {object} params
 * @param {number} params.averageDailyDemand
 * @param {number} params.leadTimeDays
 * @param {number} [params.safetyStock=0]
 * @returns {number}
 */
export function calculateReorderPoint({ averageDailyDemand, leadTimeDays, safetyStock = 0 }) {
  const leadTimeDemand = Math.max(0, averageDailyDemand) * Math.max(0, leadTimeDays);
  return Math.ceil(leadTimeDemand + Math.max(0, safetyStock));
}

/**
 * Deterministic safety-stock calculation for the MERN phase (before ML intervals).
 * Scales safety stock buffer when supplier late-delivery rate is elevated.
 * @param {object} params
 * @param {number} params.averageDailyDemand
 * @param {number} params.leadTimeDays
 * @param {number} [params.lateDeliveryRate=0] - Fraction between 0 and 1
 * @param {number} [params.demandBufferRatio=0.25] - Default 25% buffer
 * @returns {number}
 */
export function calculateRuleBasedSafetyStock({
  averageDailyDemand,
  leadTimeDays,
  lateDeliveryRate = 0,
  demandBufferRatio = 0.25,
}) {
  const clampedLateRate = Math.min(1, Math.max(0, lateDeliveryRate));
  const effectiveLeadTime = Math.max(1, leadTimeDays);
  const baseBuffer = averageDailyDemand * effectiveLeadTime * demandBufferRatio;
  const riskAdjustment = 1 + clampedLateRate;
  return Math.ceil(baseBuffer * riskAdjustment);
}

/**
 * Rounds an order quantity up to satisfy MOQ and pack size constraints.
 * @param {number} rawQuantity
 * @param {number} [moq=1]
 * @param {number} [packQuantity=1]
 * @returns {number}
 */
export function applyOrderQuantityConstraints(rawQuantity, moq = 1, packQuantity = 1) {
  if (rawQuantity <= 0) return 0;
  const minQty = Math.max(1, Math.ceil(moq || 1));
  const pack = Math.max(1, Math.ceil(packQuantity || 1));
  const afterMoq = Math.max(Math.ceil(rawQuantity), minQty);
  return Math.ceil(afterMoq / pack) * pack;
}
