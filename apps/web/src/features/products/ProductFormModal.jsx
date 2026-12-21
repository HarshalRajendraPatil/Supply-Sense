import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { CURRENCIES, PRODUCT_UNITS } from '@supplysense/contracts';
import { fromMinorUnits, toMinorUnits } from '@supplysense/utils';
import { productsApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal, Select, Textarea } from '../../components/ui/index.js';

const EMPTY_FORM = (currency) => ({
  sku: '',
  canonicalName: '',
  category: 'General',
  brand: '',
  modelNumber: '',
  description: '',
  baseUnit: 'unit',
  defaultReorderPoint: 50,
  defaultSafetyStock: 20,
  defaultMaxStock: '',
  costMajor: '',
  currency,
  status: 'active',
});

function makeSpecRow(key = '', value = '', type = 'string') {
  return {
    id: `spec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    key,
    type,
    value,
  };
}

function hydrateSpecRows(specifications) {
  if (!specifications || typeof specifications !== 'object' || Array.isArray(specifications)) {
    return [];
  }
  return Object.entries(specifications).map(([k, v]) => {
    if (typeof v === 'boolean') return makeSpecRow(k, v ? 'true' : 'false', 'boolean');
    if (typeof v === 'number') return makeSpecRow(k, String(v), 'number');
    return makeSpecRow(k, v == null ? '' : String(v), 'string');
  });
}

function buildSpecificationsPayload(rows) {
  const result = {};
  const seen = new Set();

  for (const row of rows) {
    const key = String(row.key || '').trim();
    const rawVal = String(row.value ?? '');
    if (!key && rawVal.trim() === '') continue;
    if (!key) {
      return { error: 'Each specification row with a value must have a key name.' };
    }
    if (key.startsWith('$') || key.includes('.')) {
      return { error: `Specification key "${key}" cannot start with "$" or contain ".".` };
    }
    if (seen.has(key)) {
      return { error: `Duplicate specification key "${key}". Each key must be unique.` };
    }
    seen.add(key);

    if (row.type === 'number') {
      const num = Number(rawVal);
      if (rawVal.trim() === '' || !Number.isFinite(num)) {
        return { error: `Specification "${key}" must be a valid number.` };
      }
      result[key] = num;
    } else if (row.type === 'boolean') {
      result[key] = rawVal === 'true';
    } else {
      result[key] = rawVal.trim();
    }
  }

  return { specifications: result };
}

/**
 * Reusable modal for both creating and editing canonical products,
 * including optional typed key-value specifications.
 */
export function ProductFormModal({ open, onClose, product = null, onSuccess }) {
  const { organization } = useAuth();
  const toast = useToast();
  const isEditing = Boolean(product);
  const defaultCurrency = organization?.defaultCurrency || 'INR';

  const [form, setForm] = useState(() => EMPTY_FORM(defaultCurrency));
  const [specRows, setSpecRows] = useState([]);
  const [specError, setSpecError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSpecError('');
    if (product) {
      setForm({
        sku: product.sku || '',
        canonicalName: product.canonicalName || '',
        category: product.category || 'General',
        brand: product.brand || '',
        modelNumber: product.modelNumber || '',
        description: product.description || '',
        baseUnit: product.baseUnit || 'unit',
        defaultReorderPoint: product.defaultReorderPoint ?? 0,
        defaultSafetyStock: product.defaultSafetyStock ?? 0,
        defaultMaxStock: product.defaultMaxStock ?? '',
        costMajor:
          product.standardCostMinor !== undefined
            ? String(fromMinorUnits(product.standardCostMinor, product.currency || defaultCurrency))
            : '',
        currency: product.currency || defaultCurrency,
        status: product.status || 'active',
      });
      setSpecRows(hydrateSpecRows(product.specifications));
    } else {
      setForm(EMPTY_FORM(defaultCurrency));
      setSpecRows([]);
    }
  }, [open, product, defaultCurrency]);

  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  function updateSpecRow(id, patch) {
    setSpecError('');
    setSpecRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function addSpecRow() {
    setSpecError('');
    setSpecRows((prev) => [...prev, makeSpecRow()]);
  }

  function removeSpecRow(id) {
    setSpecError('');
    setSpecRows((prev) => prev.filter((r) => r.id !== id));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const { specifications, error } = buildSpecificationsPayload(specRows);
    if (error) {
      setSpecError(error);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        sku: form.sku,
        canonicalName: form.canonicalName,
        category: form.category,
        brand: form.brand,
        modelNumber: form.modelNumber,
        description: form.description,
        specifications,
        baseUnit: form.baseUnit,
        defaultReorderPoint: Number(form.defaultReorderPoint || 0),
        defaultSafetyStock: Number(form.defaultSafetyStock || 0),
        defaultMaxStock: form.defaultMaxStock === '' ? null : Number(form.defaultMaxStock),
        standardCostMinor: toMinorUnits(form.costMajor || 0, form.currency),
        currency: form.currency,
        ...(isEditing ? { status: form.status } : {}),
      };

      if (isEditing) {
        await productsApi.update(product.id, payload);
        toast.success(`Updated ${form.sku}`);
      } else {
        await productsApi.create(payload);
        toast.success('Canonical product created');
      }
      onClose();
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={isEditing ? `Edit Product: ${product.sku}` : 'Add Canonical Product'} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="SKU" htmlFor="pf-sku" required>
            <Input id="pf-sku" value={form.sku} onChange={set('sku')} placeholder="e.g. SEN-IND-500" required />
          </Field>
          <Field label="Category" htmlFor="pf-cat">
            <Input id="pf-cat" value={form.category} onChange={set('category')} />
          </Field>
        </div>

        <Field label="Canonical Name" htmlFor="pf-name" required>
          <Input id="pf-name" value={form.canonicalName} onChange={set('canonicalName')} required />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Brand" htmlFor="pf-brand">
            <Input id="pf-brand" value={form.brand} onChange={set('brand')} />
          </Field>
          <Field label="Model Number" htmlFor="pf-model">
            <Input id="pf-model" value={form.modelNumber} onChange={set('modelNumber')} />
          </Field>
        </div>

        <Field label="Description" htmlFor="pf-desc">
          <Textarea id="pf-desc" rows={2} value={form.description} onChange={set('description')} placeholder="Optional product summary or notes" />
        </Field>

        {/* Optional Specifications Editor */}
        <div
          className="rounded-lg border p-3.5 space-y-3"
          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-subtle)' }}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm font-medium m-0" style={{ color: 'var(--text-primary)' }}>
                Specifications <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>(optional)</span>
              </h2>
              <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Add technical attributes such as grade, voltage, material, or warranty months.
              </p>
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={addSpecRow}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Specification
            </Button>
          </div>

          {specRows.length === 0 ? (
            <p className="text-xs m-0 py-1" style={{ color: 'var(--text-muted)' }}>
              No specifications added yet.
            </p>
          ) : (
            <div className="space-y-2">
              {specRows.map((row, idx) => (
                <div key={row.id} className="grid grid-cols-1 sm:grid-cols-[1fr_120px_1fr_auto] gap-2 items-end">
                  <Field label={idx === 0 ? 'Key' : undefined} htmlFor={`pf-spec-key-${idx}`}>
                    <Input
                      id={`pf-spec-key-${idx}`}
                      aria-label={`Specification key ${idx + 1}`}
                      value={row.key}
                      onChange={(e) => updateSpecRow(row.id, { key: e.target.value })}
                      placeholder="e.g. voltage"
                    />
                  </Field>
                  <Field label={idx === 0 ? 'Type' : undefined} htmlFor={`pf-spec-type-${idx}`}>
                    <Select
                      id={`pf-spec-type-${idx}`}
                      aria-label={`Specification type ${idx + 1}`}
                      value={row.type}
                      onChange={(e) => {
                        const nextType = e.target.value;
                        updateSpecRow(row.id, {
                          type: nextType,
                          value: nextType === 'boolean' ? 'true' : row.type === 'boolean' ? '' : row.value,
                        });
                      }}
                    >
                      <option value="string">Text</option>
                      <option value="number">Number</option>
                      <option value="boolean">Yes / No</option>
                    </Select>
                  </Field>
                  <Field label={idx === 0 ? 'Value' : undefined} htmlFor={`pf-spec-val-${idx}`}>
                    {row.type === 'boolean' ? (
                      <Select
                        id={`pf-spec-val-${idx}`}
                        aria-label={`Specification value ${idx + 1}`}
                        value={row.value}
                        onChange={(e) => updateSpecRow(row.id, { value: e.target.value })}
                      >
                        <option value="true">Yes (true)</option>
                        <option value="false">No (false)</option>
                      </Select>
                    ) : (
                      <Input
                        id={`pf-spec-val-${idx}`}
                        aria-label={`Specification value ${idx + 1}`}
                        type={row.type === 'number' ? 'number' : 'text'}
                        step={row.type === 'number' ? 'any' : undefined}
                        value={row.value}
                        onChange={(e) => updateSpecRow(row.id, { value: e.target.value })}
                        placeholder={row.type === 'number' ? 'e.g. 24' : 'e.g. Industrial'}
                      />
                    )}
                  </Field>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => removeSpecRow(row.id)}
                    aria-label={`Remove specification ${idx + 1}`}
                    className="h-[40px]"
                  >
                    <Trash2 className="h-4 w-4" style={{ color: 'var(--danger-text)' }} aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {specError && (
            <p role="alert" className="text-xs font-medium m-0" style={{ color: 'var(--danger-text)' }}>
              {specError}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Base Unit" htmlFor="pf-unit">
            <Select id="pf-unit" value={form.baseUnit} onChange={set('baseUnit')}>
              {PRODUCT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </Select>
          </Field>
          <Field label="Standard Cost" htmlFor="pf-cost">
            <Input id="pf-cost" type="number" step={form.currency === 'JPY' ? '1' : '0.01'} min="0" value={form.costMajor} onChange={set('costMajor')} />
          </Field>
          <Field label="Currency" htmlFor="pf-cur">
            <Select id="pf-cur" value={form.currency} onChange={set('currency')}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Default ROP" htmlFor="pf-rop">
            <Input id="pf-rop" type="number" min="0" value={form.defaultReorderPoint} onChange={set('defaultReorderPoint')} />
          </Field>
          <Field label="Default Safety Stock" htmlFor="pf-ss">
            <Input id="pf-ss" type="number" min="0" value={form.defaultSafetyStock} onChange={set('defaultSafetyStock')} />
          </Field>
          <Field label="Max Stock (optional)" htmlFor="pf-max">
            <Input id="pf-max" type="number" min="0" value={form.defaultMaxStock} onChange={set('defaultMaxStock')} placeholder="None" />
          </Field>
        </div>

        {isEditing && (
          <Field label="Status" htmlFor="pf-status">
            <Select id="pf-status" value={form.status} onChange={set('status')}>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </Select>
          </Field>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>{isEditing ? 'Save Changes' : 'Save Product'}</Button>
        </div>
      </form>
    </Modal>
  );
}
