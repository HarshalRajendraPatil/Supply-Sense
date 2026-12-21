import { useEffect, useState } from 'react';
import { CURRENCIES, SUPPLIER_STATUSES } from '@supplysense/contracts';
import { suppliersApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { humanizeLabel } from '../../utils/format.js';
import { Button, Field, Input, Modal, Select, Textarea } from '../../components/ui/index.js';

const EMPTY_FORM = (currency) => ({
  name: '',
  code: '',
  taxId: '',
  contactName: '',
  email: '',
  phone: '',
  address: '',
  paymentTerms: 'Net 30',
  defaultCurrency: currency,
  quotedLeadTimeDays: 7,
  notes: '',
  status: 'active',
});

/**
 * Reusable modal for creating and editing supplier records & status.
 */
export function SupplierFormModal({ open, onClose, supplier = null, onSuccess }) {
  const { organization } = useAuth();
  const toast = useToast();
  const isEditing = Boolean(supplier);
  const defaultCurrency = organization?.defaultCurrency || 'INR';

  const [form, setForm] = useState(() => EMPTY_FORM(defaultCurrency));
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (supplier) {
      setForm({
        name: supplier.name || '',
        code: supplier.code || '',
        taxId: supplier.taxId || '',
        contactName: supplier.contactName || '',
        email: supplier.email || '',
        phone: supplier.phone || '',
        address: supplier.address || '',
        paymentTerms: supplier.paymentTerms || 'Net 30',
        defaultCurrency: supplier.defaultCurrency || defaultCurrency,
        quotedLeadTimeDays: supplier.quotedLeadTimeDays ?? 7,
        notes: supplier.notes || '',
        status: supplier.status || 'active',
      });
    } else {
      setForm(EMPTY_FORM(defaultCurrency));
    }
  }, [open, supplier, defaultCurrency]);

  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        ...form,
        quotedLeadTimeDays: form.quotedLeadTimeDays === '' ? 7 : Number(form.quotedLeadTimeDays),
        ...(isEditing ? { status: form.status } : {}),
      };
      if (isEditing) {
        await suppliersApi.update(supplier.id, payload);
        toast.success(`Updated ${form.name}`);
      } else {
        await suppliersApi.create(payload);
        toast.success('Supplier created');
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
    <Modal open={open} onClose={onClose} title={isEditing ? `Edit Supplier: ${supplier.name}` : 'Add Supplier'}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Supplier Name" htmlFor="sf-name" required>
            <Input id="sf-name" value={form.name} onChange={set('name')} required />
          </Field>
          <Field label="Code" htmlFor="sf-code">
            <Input id="sf-code" value={form.code} onChange={set('code')} placeholder="SUP-01" />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Contact Name" htmlFor="sf-contact">
            <Input id="sf-contact" value={form.contactName} onChange={set('contactName')} />
          </Field>
          <Field label="Tax ID (GSTIN / TRN)" htmlFor="sf-tax">
            <Input id="sf-tax" value={form.taxId} onChange={set('taxId')} />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Email" htmlFor="sf-email">
            <Input id="sf-email" type="email" value={form.email} onChange={set('email')} />
          </Field>
          <Field label="Phone" htmlFor="sf-phone">
            <Input id="sf-phone" value={form.phone} onChange={set('phone')} />
          </Field>
        </div>
        <Field label="Address" htmlFor="sf-addr">
          <Input id="sf-addr" value={form.address} onChange={set('address')} />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Lead Time (days)" htmlFor="sf-lead">
            <Input id="sf-lead" type="number" min="0" value={form.quotedLeadTimeDays} onChange={set('quotedLeadTimeDays')} />
          </Field>
          <Field label="Currency" htmlFor="sf-cur">
            <Select id="sf-cur" value={form.defaultCurrency} onChange={set('defaultCurrency')}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Payment Terms" htmlFor="sf-terms">
            <Input id="sf-terms" value={form.paymentTerms} onChange={set('paymentTerms')} />
          </Field>
        </div>
        {isEditing && (
          <Field label="Status" htmlFor="sf-status">
            <Select id="sf-status" value={form.status} onChange={set('status')}>
              {SUPPLIER_STATUSES.map((s) => <option key={s} value={s}>{humanizeLabel(s)}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Notes" htmlFor="sf-notes">
          <Textarea id="sf-notes" rows={2} value={form.notes} onChange={set('notes')} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>{isEditing ? 'Save Changes' : 'Save Supplier'}</Button>
        </div>
      </form>
    </Modal>
  );
}
