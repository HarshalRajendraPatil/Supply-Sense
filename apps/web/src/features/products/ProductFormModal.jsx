import { useEffect, useState } from 'react';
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

/**
 * Reusable modal for both creating and editing canonical products.
 */
export function ProductFormModal({ open, onClose, product = null, onSuccess }) {
  const { organization } = useAuth();
  const toast = useToast();
  const isEditing = Boolean(product);
  const defaultCurrency = organization?.defaultCurrency || 'INR';

  const [form, setForm] = useState(() => EMPTY_FORM(defaultCurrency));
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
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
    } else {
      setForm(EMPTY_FORM(defaultCurrency));
    }
  }, [open, product, defaultCurrency]);

  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        sku: form.sku,
        canonicalName: form.canonicalName,
        category: form.category,
        brand: form.brand,
        modelNumber: form.modelNumber,
        description: form.description,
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
    <Modal open={open} onClose={onClose} title={isEditing ? `Edit Product: ${product.sku}` : 'Add Canonical Product'}>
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
          <Textarea id="pf-desc" rows={2} value={form.description} onChange={set('description')} placeholder="Optional specs or notes" />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Base Unit" htmlFor="pf-unit">
            <Select id="pf-unit" value={form.baseUnit} onChange={set('baseUnit')}>
              {PRODUCT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </Select>
          </Field>
          <Field label="Standard Cost" htmlFor="pf-cost">
            <Input id="pf-cost" type="number" step="0.01" min="0" value={form.costMajor} onChange={set('costMajor')} />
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
