import {
  applyOrderQuantityConstraints,
  calculateAvailableToPromise,
  calculateInventoryPosition,
  calculateLineTotalMinor,
  calculateReorderPoint,
  calculateRuleBasedSafetyStock,
  determineStockStatus,
  evaluateDeliveryTimeliness,
  normalizeDocumentIdentifier,
  normalizeSku,
  normalizeUnitPriceMinor,
  toMinorUnits,
} from '@supplysense/utils';
import { hasPermission, PERMISSIONS } from '@supplysense/contracts';

describe('Shared domain utilities & RBAC matrix', () => {
  test('computes monetary line totals safely in minor units', () => {
    const unitPriceMinor = toMinorUnits(240, 'INR');
    expect(unitPriceMinor).toBe(24000);
    const calc = calculateLineTotalMinor({
      quantity: 10,
      unitPriceMinor,
      discountPercent: 10,
      taxPercent: 18,
    });
    expect(calc.subtotalMinor).toBe(240000);
    expect(calc.discountMinor).toBe(24000);
    expect(calc.taxableMinor).toBe(216000);
    expect(calc.taxMinor).toBe(38880);
    expect(calc.lineTotalMinor).toBe(254880);
  });

  test('normalizes pack prices into per-unit minor units', () => {
    expect(normalizeUnitPriceMinor(100000, 10)).toBe(10000);
    expect(normalizeSku('  sen ind 500  ')).toBe('SEN-IND-500');
    expect(normalizeDocumentIdentifier(' inv / 2026 001 ')).toBe('INV-2026-001');
  });

  test('computes inventory position, ATP, and stock statuses', () => {
    expect(
      calculateInventoryPosition({ onHandQuantity: 100, incomingQuantity: 30, reservedQuantity: 20 }),
    ).toBe(110);
    expect(calculateAvailableToPromise({ onHandQuantity: 100, reservedQuantity: 20 })).toBe(80);
    expect(determineStockStatus({ onHandQuantity: 0, inventoryPosition: 0, reorderPoint: 50 })).toBe('out_of_stock');
    expect(determineStockStatus({ onHandQuantity: 15, inventoryPosition: 15, reorderPoint: 50, safetyStock: 20 })).toBe('critical');
    expect(determineStockStatus({ onHandQuantity: 40, inventoryPosition: 40, reorderPoint: 50, safetyStock: 20 })).toBe('low');
    expect(determineStockStatus({ onHandQuantity: 55, inventoryPosition: 55, reorderPoint: 50, safetyStock: 20 })).toBe('approaching_reorder');
    expect(determineStockStatus({ onHandQuantity: 400, inventoryPosition: 400, reorderPoint: 50, maxStockLevel: 200 })).toBe('overstock');
    expect(determineStockStatus({ onHandQuantity: 100, inventoryPosition: 100, reorderPoint: 50, safetyStock: 20, maxStockLevel: 200 })).toBe('healthy');
  });

  test('computes reorder point, safety stock, and MOQ/pack constraints', () => {
    const ssLowRisk = calculateRuleBasedSafetyStock({ averageDailyDemand: 10, leadTimeDays: 5, lateDeliveryRate: 0 });
    const ssHighRisk = calculateRuleBasedSafetyStock({ averageDailyDemand: 10, leadTimeDays: 5, lateDeliveryRate: 0.6 });
    expect(ssHighRisk).toBeGreaterThan(ssLowRisk);
    expect(calculateReorderPoint({ averageDailyDemand: 10, leadTimeDays: 5, safetyStock: 20 })).toBe(70);
    expect(applyOrderQuantityConstraints(130, 50, 25)).toBe(150);
    expect(applyOrderQuantityConstraints(10, 50, 10)).toBe(50);
  });

  test('evaluates late delivery with explicit grace days', () => {
    expect(evaluateDeliveryTimeliness('2026-11-10', '2026-11-11', 1)).toEqual({
      isLate: false,
      delayDays: 1,
    });
    expect(evaluateDeliveryTimeliness('2026-11-10', '2026-11-13', 1)).toEqual({
      isLate: true,
      delayDays: 3,
    });
  });

  test('enforces RBAC permissions correctly', () => {
    expect(hasPermission('admin', PERMISSIONS.MEMBERS_MANAGE)).toBe(true);
    expect(hasPermission('procurement_manager', PERMISSIONS.RECOMMENDATIONS_APPROVE)).toBe(true);
    expect(hasPermission('inventory_manager', PERMISSIONS.RECOMMENDATIONS_APPROVE)).toBe(false);
    expect(hasPermission('inventory_manager', PERMISSIONS.INVENTORY_WRITE)).toBe(true);
    expect(hasPermission('viewer', PERMISSIONS.PRODUCTS_WRITE)).toBe(false);
  });
});
