import { useState } from 'react';
import { PackagePlus, UserPlus, X } from 'lucide-react';
import { CURRENCIES, PRODUCT_UNITS } from '@supplysense/contracts';
import { toMinorUnits } from '@supplysense/utils';
import { productsApi, suppliersApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Select } from '../../components/ui/index.js';

/**
 * Inline quick-create panel for registering a brand-new supplier directly inside
 * DocumentReviewModal without nesting a second `<dialog>` modal.
 */
export function QuickAddSupplierCard({
  initialName = '',
  initialCode = '',
  initialTaxId = '',
  initialPaymentTerms = 'Net 30',
  initialCurrency = 'INR',
  onCreated,
  onCancel,
}) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({
    name: initialName || '',
    code: initialCode || '',
    taxId: initialTaxId || '',
    paymentTerms: initialPaymentTerms || 'Net 30',
    defaultCurrency: initialCurrency || 'INR',
  });

  async function handleSave() {
    setError('');
    if (draft.name.trim().length < 2) {
      setError('Supplier name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    try {
      const res = await suppliersApi.create({
        name: draft.name.trim(),
        code: draft.code.trim().toUpperCase(),
        taxId: draft.taxId.trim(),
        paymentTerms: draft.paymentTerms.trim() || 'Net 30',
        defaultCurrency: draft.defaultCurrency || 'INR',
      });
      const created = res?.supplier;
      if (!created?.id) {
        throw new Error('Server did not return the created supplier.');
      }
      toast.success(`Supplier "${created.name}" created and selected`);
      onCreated?.(created);
    } catch (err) {
      setError(err?.message || 'Could not create supplier.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="rounded-xl border p-3.5 space-y-3"
      style={{
        borderColor: 'var(--brand)',
        background: 'var(--bg-subtle)',
      }}
      data-testid="quick-add-supplier-card"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
          <UserPlus className="h-4 w-4" style={{ color: 'var(--brand)' }} aria-hidden="true" />
          Quick-Add New Supplier
        </span>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel quick-add supplier"
          className="rounded p-1 cursor-pointer hover:opacity-80"
          style={{ color: 'var(--text-muted)' }}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {error && (
        <p className="text-xs font-medium m-0" style={{ color: 'var(--danger-text)' }} role="alert">
          {error}
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <Field label="Supplier Name" htmlFor="qa-sup-name" required>
          <Input
            id="qa-sup-name"
            value={draft.name}
            onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
            placeholder="e.g. Acme Industrial Pvt Ltd"
          />
        </Field>
        <Field label="Supplier Code" htmlFor="qa-sup-code">
          <Input
            id="qa-sup-code"
            value={draft.code}
            onChange={(e) => setDraft((p) => ({ ...p, code: e.target.value }))}
            placeholder="e.g. SUP-ACME"
          />
        </Field>
        <Field label="Tax ID / GST" htmlFor="qa-sup-tax">
          <Input
            id="qa-sup-tax"
            value={draft.taxId}
            onChange={(e) => setDraft((p) => ({ ...p, taxId: e.target.value }))}
            placeholder="e.g. 27AABCU9603R1ZM"
          />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Payment Terms" htmlFor="qa-sup-terms">
            <Input
              id="qa-sup-terms"
              value={draft.paymentTerms}
              onChange={(e) => setDraft((p) => ({ ...p, paymentTerms: e.target.value }))}
            />
          </Field>
          <Field label="Currency" htmlFor="qa-sup-cur">
            <Select
              id="qa-sup-cur"
              value={draft.defaultCurrency}
              onChange={(e) => setDraft((p) => ({ ...p, defaultCurrency: e.target.value }))}
            >
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="button" size="sm" loading={saving} onClick={handleSave}>
          Create &amp; Select Supplier
        </Button>
      </div>
    </div>
  );
}

/**
 * Inline quick-create panel for registering a brand-new catalog product (SKU)
 * directly from an unmatched line item inside LineItemsEditor.
 */
export function QuickAddProductCard({
  index,
  initialSku = '',
  initialName = '',
  initialUnit = 'unit',
  initialCostMajor = '',
  currency = 'INR',
  onCreated,
  onCancel,
}) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({
    sku: initialSku || '',
    canonicalName: initialName || '',
    baseUnit: PRODUCT_UNITS.includes(initialUnit) ? initialUnit : 'unit',
    standardCostMajor: initialCostMajor !== '' && initialCostMajor != null ? String(initialCostMajor) : '0',
    category: 'General',
  });

  async function handleSave() {
    setError('');
    if (!draft.sku.trim()) {
      setError('SKU is required.');
      return;
    }
    if (draft.canonicalName.trim().length < 2) {
      setError('Product name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    try {
      const costNum = Number(draft.standardCostMajor || 0);
      const standardCostMinor = Number.isFinite(costNum) && costNum >= 0
        ? toMinorUnits(costNum, currency)
        : 0;
      const res = await productsApi.create({
        sku: draft.sku.trim().toUpperCase(),
        canonicalName: draft.canonicalName.trim(),
        category: draft.category.trim() || 'General',
        baseUnit: draft.baseUnit,
        standardCostMinor,
        currency,
      });
      const created = res?.product;
      if (!created?.id) {
        throw new Error('Server did not return the created product.');
      }
      toast.success(`Product "${created.sku}" created and linked to Item #${index + 1}`);
      onCreated?.(created);
    } catch (err) {
      setError(err?.message || 'Could not create product.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="rounded-lg border p-3 space-y-2.5"
      style={{ borderColor: 'var(--brand)', background: 'var(--bg-surface)' }}
      data-testid={`quick-add-product-card-${index}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
          <PackagePlus className="h-3.5 w-3.5" style={{ color: 'var(--brand)' }} aria-hidden="true" />
          Quick-Add Product for Item #{index + 1}
        </span>
        <button
          type="button"
          onClick={onCancel}
          aria-label={`Cancel quick-add product ${index + 1}`}
          className="rounded p-0.5 cursor-pointer hover:opacity-80"
          style={{ color: 'var(--text-muted)' }}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {error && (
        <p className="text-xs font-medium m-0" style={{ color: 'var(--danger-text)' }} role="alert">
          {error}
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Field label="SKU" htmlFor={`qa-prod-sku-${index}`} required>
          <Input
            id={`qa-prod-sku-${index}`}
            value={draft.sku}
            onChange={(e) => setDraft((p) => ({ ...p, sku: e.target.value }))}
            placeholder="e.g. PKG-479-157"
          />
        </Field>
        <Field label="Product Name" htmlFor={`qa-prod-name-${index}`} required>
          <Input
            id={`qa-prod-name-${index}`}
            value={draft.canonicalName}
            onChange={(e) => setDraft((p) => ({ ...p, canonicalName: e.target.value }))}
          />
        </Field>
        <Field label="Base Unit" htmlFor={`qa-prod-unit-${index}`}>
          <Select
            id={`qa-prod-unit-${index}`}
            value={draft.baseUnit}
            onChange={(e) => setDraft((p) => ({ ...p, baseUnit: e.target.value }))}
          >
            {PRODUCT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </Select>
        </Field>
        <Field label={`Standard Cost (${currency})`} htmlFor={`qa-prod-cost-${index}`}>
          <Input
            id={`qa-prod-cost-${index}`}
            type="number"
            min="0"
            step={currency === 'JPY' ? '1' : '0.01'}
            value={draft.standardCostMajor}
            onChange={(e) => setDraft((p) => ({ ...p, standardCostMajor: e.target.value }))}
          />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="button" size="sm" loading={saving} onClick={handleSave}>
          Create &amp; Link SKU
        </Button>
      </div>
    </div>
  );
}
