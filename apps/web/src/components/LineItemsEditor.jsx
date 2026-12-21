import { Plus, Trash2 } from 'lucide-react';
import { calculateLineTotalMinor, fromMinorUnits, toMinorUnits } from '@supplysense/utils';
import { formatCurrency } from '../utils/format.js';
import { Button, Field, Input, Select } from './ui/index.js';

export function createEmptyLineItem(defaultTaxPercent = 18) {
  return {
    key: `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    productId: '',
    description: '',
    quantity: 1,
    unit: 'unit',
    unitPriceMajor: '',
    discountPercent: 0,
    taxPercent: defaultTaxPercent,
  };
}

/**
 * Converts persisted minor-unit line items (e.g. from document extraction)
 * into editable UI row objects for LineItemsEditor.
 */
export function hydrateLineItems(items = [], currency = 'INR', defaultTaxPercent = 18) {
  if (!Array.isArray(items) || items.length === 0) {
    return [createEmptyLineItem(defaultTaxPercent)];
  }
  return items.map((item, idx) => ({
    key: `line-${idx}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    productId: item.productId?._id || item.productId || '',
    description: item.description || '',
    quantity: item.quantity ?? 1,
    unit: item.unit || 'unit',
    unitPriceMajor:
      item.unitPriceMinor !== undefined && item.unitPriceMinor !== null
        ? String(fromMinorUnits(item.unitPriceMinor, currency))
        : '',
    discountPercent: item.discountPercent ?? 0,
    taxPercent: item.taxPercent ?? defaultTaxPercent,
  }));
}

function safeMinor(amountMajor, currency) {
  const num = Number(amountMajor);
  if (!Number.isFinite(num) || num < 0) return 0;
  return toMinorUnits(num, currency);
}

export function computePreviewLine(row, currency) {
  const qty = Number(row.quantity);
  const unitPriceMinor = safeMinor(row.unitPriceMajor || 0, currency);
  const discountPercent = Math.min(100, Math.max(0, Number(row.discountPercent || 0)));
  const taxPercent = Math.min(100, Math.max(0, Number(row.taxPercent || 0)));
  if (!Number.isFinite(qty) || qty <= 0) {
    return { subtotalMinor: 0, discountMinor: 0, taxableMinor: 0, taxMinor: 0, lineTotalMinor: 0 };
  }
  return calculateLineTotalMinor({ quantity: qty, unitPriceMinor, discountPercent, taxPercent });
}

export function buildLineItemsPayload(rows, products, currency) {
  return rows.map((row) => {
    const prod = products.find((p) => p.id === row.productId);
    return {
      productId: row.productId || null,
      description: (row.description || prod?.canonicalName || 'Line item').trim(),
      quantity: Number(row.quantity),
      unit: prod?.baseUnit || row.unit || 'unit',
      unitPriceMinor: toMinorUnits(row.unitPriceMajor || 0, currency),
      discountPercent: Number(row.discountPercent || 0),
      taxPercent: Number(row.taxPercent || 0),
    };
  });
}

export function LineItemsEditor({
  rows,
  onChange,
  products,
  currency,
  idPrefix = 'line',
  requireProduct = false,
  showDescription = true,
  defaultTaxPercent = 18,
  quantityMin = '1',
  quantityStep = '1',
}) {
  function updateRow(index, patch) {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function handleProductSelect(index, productId) {
    const prod = products.find((p) => p.id === productId);
    const row = rows[index];
    const nextPatch = {
      productId,
      unit: prod?.baseUnit || row.unit || 'unit',
    };
    if (!showDescription || !row.description) {
      nextPatch.description = prod?.canonicalName || '';
    }
    if ((row.unitPriceMajor === '' || row.unitPriceMajor == null) && prod?.standardCostMinor != null) {
      if (!prod.currency || prod.currency === currency) {
        nextPatch.unitPriceMajor = String(fromMinorUnits(prod.standardCostMinor, currency));
      }
    }
    updateRow(index, nextPatch);
  }

  function addRow() {
    onChange([...rows, createEmptyLineItem(defaultTaxPercent)]);
  }

  function removeRow(index) {
    if (rows.length <= 1) return;
    onChange(rows.filter((_, i) => i !== index));
  }

  const totals = rows.reduce(
    (acc, row) => {
      const calc = computePreviewLine(row, currency);
      return {
        subtotalMinor: acc.subtotalMinor + calc.taxableMinor,
        taxMinor: acc.taxMinor + calc.taxMinor,
        totalAmountMinor: acc.totalAmountMinor + calc.lineTotalMinor,
      };
    },
    { subtotalMinor: 0, taxMinor: 0, totalAmountMinor: 0 },
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          Line Items ({rows.length})
        </span>
        <Button type="button" size="sm" variant="secondary" onClick={addRow}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add Line
        </Button>
      </div>

      <div className="space-y-2.5">
        {rows.map((row, index) => {
          const calc = computePreviewLine(row, currency);
          return (
            <div
              key={row.key}
              className="rounded-lg border p-3 space-y-2.5"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--surface-sunken)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                  Item #{index + 1}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono-data text-xs font-semibold tabular-nums">
                    {formatCurrency(calc.lineTotalMinor, currency)}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={rows.length <= 1}
                    aria-label={`Remove line item ${index + 1}`}
                    onClick={() => removeRow(index)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <div className={`grid grid-cols-1 ${showDescription ? 'sm:grid-cols-2' : ''} gap-2.5`}>
                <Field label={requireProduct ? 'Product' : 'Product (optional)'} htmlFor={`${idPrefix}-prod-${index}`} required={requireProduct}>
                  <Select
                    id={`${idPrefix}-prod-${index}`}
                    value={row.productId}
                    onChange={(e) => handleProductSelect(index, e.target.value)}
                    required={requireProduct}
                  >
                    <option value="">{requireProduct ? 'Select product...' : 'Unlinked item'}</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>
                    ))}
                  </Select>
                </Field>
                {showDescription && (
                  <Field label="Description" htmlFor={`${idPrefix}-desc-${index}`} required>
                    <Input
                      id={`${idPrefix}-desc-${index}`}
                      value={row.description}
                      onChange={(e) => updateRow(index, { description: e.target.value })}
                      placeholder="Item description"
                      required
                    />
                  </Field>
                )}
              </div>

              {(() => {
                const selectedProd = products.find((p) => p.id === row.productId);
                if (selectedProd?.currency && selectedProd.currency !== currency) {
                  return (
                    <p className="text-xs m-0" style={{ color: 'var(--warning-text)' }}>
                      Note: {selectedProd.sku} standard cost is in {selectedProd.currency}; enter unit price in {currency}.
                    </p>
                  );
                }
                return null;
              })()}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <Field label="Quantity" htmlFor={`${idPrefix}-qty-${index}`} required>
                  <Input
                    id={`${idPrefix}-qty-${index}`}
                    type="number"
                    min={quantityMin}
                    step={quantityStep}
                    value={row.quantity}
                    onChange={(e) => updateRow(index, { quantity: e.target.value })}
                    required
                  />
                </Field>
                <Field label="Unit Price" htmlFor={`${idPrefix}-price-${index}`} required>
                  <Input
                    id={`${idPrefix}-price-${index}`}
                    type="number"
                    step={currency === 'JPY' ? '1' : '0.01'}
                    min="0"
                    value={row.unitPriceMajor}
                    onChange={(e) => updateRow(index, { unitPriceMajor: e.target.value })}
                    required
                  />
                </Field>
                <Field label="Discount %" htmlFor={`${idPrefix}-disc-${index}`}>
                  <Input
                    id={`${idPrefix}-disc-${index}`}
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={row.discountPercent}
                    onChange={(e) => updateRow(index, { discountPercent: e.target.value })}
                  />
                </Field>
                <Field label="Tax %" htmlFor={`${idPrefix}-tax-${index}`}>
                  <Input
                    id={`${idPrefix}-tax-${index}`}
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={row.taxPercent}
                    onChange={(e) => updateRow(index, { taxPercent: e.target.value })}
                  />
                </Field>
              </div>
            </div>
          );
        })}
      </div>

      <div
        className="flex flex-wrap items-center justify-end gap-4 rounded-lg border px-3.5 py-2.5 text-xs"
        style={{ borderColor: 'var(--border-subtle)', background: 'var(--surface-panel)' }}
      >
        <span>
          <span style={{ color: 'var(--text-muted)' }}>Subtotal: </span>
          <span className="font-mono-data tabular-nums font-medium">{formatCurrency(totals.subtotalMinor, currency)}</span>
        </span>
        <span>
          <span style={{ color: 'var(--text-muted)' }}>Tax: </span>
          <span className="font-mono-data tabular-nums font-medium">{formatCurrency(totals.taxMinor, currency)}</span>
        </span>
        <span className="text-sm font-semibold">
          <span style={{ color: 'var(--text-muted)' }}>Total: </span>
          <span className="font-mono-data tabular-nums">{formatCurrency(totals.totalAmountMinor, currency)}</span>
        </span>
      </div>
    </div>
  );
}
