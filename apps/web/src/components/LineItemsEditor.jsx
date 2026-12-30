import { useState } from 'react';
import { PackagePlus, Plus, Trash2 } from 'lucide-react';
import { calculateLineTotalMinor, fromMinorUnits, toMinorUnits } from '@supplysense/utils';
import { formatCurrency } from '../utils/format.js';
import { Button, Field, Input, Select } from './ui/index.js';
import { QuickAddProductCard } from '../features/documents/QuickCreateCards.jsx';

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
    confidence: item.confidence ?? null,
    extractedSku: item.extractedSku || '',
    matchMethod: item.matchMethod || '',
    matchConfidence: item.matchConfidence ?? null,
    semanticSimilarity: item.semanticSimilarity ?? null,
    conflictReason: item.conflictReason || '',
    candidates: Array.isArray(item.candidates) ? item.candidates : [],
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

function formatMatchLabel(matchMethod) {
  const labels = {
    sku: 'SKU match',
    sku_fuzzy: 'SKU fuzzy',
    sku_in_description: 'SKU in desc',
    supplier_sku: 'Supplier SKU',
    name_exact: 'Exact name',
    supplier_name_exact: 'Supplier alias',
    name_fuzzy: 'Desc match',
    supplier_name_fuzzy: 'Alias match',
    semantic_minilm: 'Semantic match',
    learned_feedback: 'Learned match',
    semantic_conflict: 'Spec conflict',
    feedback_rejected: 'Rejected before',
    unmatched: 'Unmatched',
  };
  return labels[matchMethod] || '';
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
  showMatchBadges = false,
  canQuickAddProduct = false,
  onProductCreated = null,
}) {
  const [quickAddRowIndex, setQuickAddRowIndex] = useState(null);
  function updateRow(index, patch) {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function handleProductSelect(index, productId) {
    const prod = products.find((p) => p.id === productId);
    const row = rows[index];
    const nextPatch = {
      productId,
      unit: prod?.baseUnit || row.unit || 'unit',
      ...(row.matchMethod
        ? {
            matchMethod: productId ? 'manual_override' : 'unmatched',
            matchConfidence: null,
            candidates: productId ? [] : row.candidates,
          }
        : {}),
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
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                    Item #{index + 1}
                  </span>
                  {showMatchBadges && row.matchMethod && row.matchMethod !== 'manual_override' && (() => {
                    const label = formatMatchLabel(row.matchMethod);
                    if (!label) return null;
                    const isConflict =
                      row.matchMethod === 'semantic_conflict' || row.matchMethod === 'feedback_rejected';
                    const isMatched = !isConflict && row.matchMethod !== 'unmatched' && Boolean(row.productId);
                    const isHigh = isMatched && Number(row.matchConfidence ?? 0) >= 0.78;
                    const pct = isMatched && row.matchConfidence != null ? ` · ${Math.round(row.matchConfidence * 100)}%` : '';
                    return (
                      <span
                        className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium border"
                        style={{
                          background: isConflict
                            ? 'var(--danger-bg)'
                            : isHigh
                              ? 'var(--success-bg)'
                              : isMatched
                                ? 'var(--warning-bg)'
                                : 'var(--bg-subtle)',
                          color: isConflict
                            ? 'var(--danger-text)'
                            : isHigh
                              ? 'var(--success-text)'
                              : isMatched
                                ? 'var(--warning-text)'
                                : 'var(--text-muted)',
                          borderColor: isConflict
                            ? 'var(--danger-border)'
                            : isHigh
                              ? 'var(--success-border)'
                              : isMatched
                                ? 'var(--warning-border)'
                                : 'var(--border)',
                        }}
                      >
                        {label}{pct}
                        {!isMatched && row.extractedSku ? ` (${row.extractedSku})` : ''}
                      </span>
                    );
                  })()}
                  {showMatchBadges && row.matchMethod === 'manual_override' && (
                    <span
                      className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium border"
                      style={{
                        background: 'var(--info-bg)',
                        color: 'var(--info-text)',
                        borderColor: 'var(--info-border)',
                      }}
                    >
                      Manually selected
                    </span>
                  )}
                </div>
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

              {/* "Did you mean?" candidate pills + inline Quick-Add Product action */}
              {showMatchBadges && (!row.productId || (row.matchConfidence != null && row.matchConfidence < 0.78)) && (
                <div className="space-y-2">
                  {row.conflictReason && (
                    <p className="text-[11px] font-medium m-0" style={{ color: 'var(--danger-text)' }}>
                      {row.conflictReason}
                    </p>
                  )}
                  {Array.isArray(row.candidates) && row.candidates.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span style={{ color: 'var(--text-muted)' }}>Did you mean:</span>
                      {row.candidates.map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => {
                            const prod = products.find((p) => p.id === cand.id);
                            updateRow(index, {
                              productId: cand.id,
                              unit: prod?.baseUnit || row.unit || 'unit',
                              matchMethod: 'manual_override',
                              matchConfidence: null,
                              candidates: [],
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 cursor-pointer hover:opacity-85 transition-opacity"
                          style={{
                            borderColor: 'var(--brand)',
                            background: 'var(--brand-soft)',
                            color: 'var(--brand-soft-text)',
                          }}
                        >
                          <span className="font-mono-data font-medium">{cand.sku}</span>
                          <span>· {Math.round((cand.score || 0) * 100)}%</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {!row.productId && canQuickAddProduct && quickAddRowIndex !== index && (
                    <button
                      type="button"
                      onClick={() => setQuickAddRowIndex(index)}
                      className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer hover:underline"
                      style={{ color: 'var(--brand)' }}
                    >
                      <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                      Quick-Add Product{row.extractedSku ? ` (${row.extractedSku})` : ''}
                    </button>
                  )}
                  {quickAddRowIndex === index && (
                    <QuickAddProductCard
                      index={index}
                      initialSku={row.extractedSku || ''}
                      initialName={row.description || ''}
                      initialUnit={row.unit || 'unit'}
                      initialCostMajor={row.unitPriceMajor}
                      currency={currency}
                      onCancel={() => setQuickAddRowIndex(null)}
                      onCreated={(created) => {
                        onProductCreated?.(created);
                        updateRow(index, {
                          productId: created.id,
                          unit: created.baseUnit || row.unit || 'unit',
                          matchMethod: 'manual_override',
                          matchConfidence: null,
                          candidates: [],
                        });
                        setQuickAddRowIndex(null);
                      }}
                    />
                  )}
                </div>
              )}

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
