import { useEffect, useState } from 'react';
import { Check, XCircle } from 'lucide-react';
import { CURRENCIES } from '@supplysense/contracts';
import { documentsApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  buildLineItemsPayload,
  hydrateLineItems,
  LineItemsEditor,
} from '../../components/LineItemsEditor.jsx';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';

export function DocumentReviewModal({
  doc,
  suppliers,
  products,
  defaultCurrency = 'INR',
  canApprove = false,
  onClose,
  onUpdated,
}) {
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [form, setForm] = useState({
    supplierId: '',
    invoiceNumber: '',
    invoiceDate: new Date().toISOString().slice(0, 10),
    paymentTerms: 'Net 30',
    supplierTaxId: '',
    currency: defaultCurrency,
    notes: '',
  });
  const [lineItems, setLineItems] = useState(() => hydrateLineItems([], defaultCurrency));

  useEffect(() => {
    if (!doc) return;
    const currency = doc.extraction?.currency || defaultCurrency;
    setRejectMode(false);
    setRejectReason('');
    setForm({
      supplierId: doc.supplier?.id || doc.supplierId?._id || doc.supplierId || '',
      invoiceNumber: doc.extraction?.invoiceNumber || '',
      invoiceDate: doc.extraction?.invoiceDate || new Date().toISOString().slice(0, 10),
      paymentTerms: doc.extraction?.paymentTerms || 'Net 30',
      supplierTaxId: doc.extraction?.supplierTaxId || '',
      currency,
      notes: doc.extraction?.notes || '',
    });
    setLineItems(hydrateLineItems(doc.extraction?.lineItems, currency));
  }, [doc, defaultCurrency]);

  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  async function saveExtraction({ approve = false }) {
    if (!doc) return;
    setSubmitting(true);
    try {
      const payloadLines = buildLineItemsPayload(lineItems, products, form.currency);
      await documentsApi.updateExtraction(doc.id, {
        supplierId: form.supplierId || null,
        invoiceNumber: form.invoiceNumber,
        invoiceDate: form.invoiceDate,
        paymentTerms: form.paymentTerms,
        supplierTaxId: form.supplierTaxId,
        currency: form.currency,
        notes: form.notes,
        lineItems: payloadLines,
      });

      if (approve) {
        await documentsApi.approve(doc.id, {
          supplierId: form.supplierId || undefined,
          invoiceNumber: form.invoiceNumber || undefined,
          invoiceDate: form.invoiceDate || undefined,
          currency: form.currency,
          notes: form.notes,
        });
        toast.success(`Document approved (${payloadLines.length} line item(s)) and converted into an Invoice`);
      } else {
        toast.success(`Extracted fields saved (${payloadLines.length} line item(s))`);
      }
      onClose();
      onUpdated?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReject() {
    if (!doc) return;
    setSubmitting(true);
    try {
      await documentsApi.reject(doc.id, { reason: rejectReason });
      toast.success('Document rejected and removed from active review');
      onClose();
      onUpdated?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={Boolean(doc)} onClose={onClose} title={`Review: ${doc?.originalFileName || ''}`} size="lg">
      {doc && (
        <div className="space-y-4">
          <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
            Enter or verify supplier invoice fields manually until Python OCR/NLP extraction is connected.
            Approving creates a verified Invoice record atomically.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Supplier" htmlFor="ext-sup" required>
              <Select id="ext-sup" value={form.supplierId} onChange={set('supplierId')}>
                <option value="">Select supplier...</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="Invoice Number" htmlFor="ext-inv" required>
              <Input id="ext-inv" value={form.invoiceNumber} onChange={set('invoiceNumber')} placeholder="INV-1045" />
            </Field>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Invoice Date" htmlFor="ext-date" required>
              <Input id="ext-date" type="date" value={form.invoiceDate} onChange={set('invoiceDate')} />
            </Field>
            <Field label="Payment Terms" htmlFor="ext-terms">
              <Input id="ext-terms" value={form.paymentTerms} onChange={set('paymentTerms')} placeholder="Net 30" />
            </Field>
            <Field label="Currency" htmlFor="ext-cur">
              <Select id="ext-cur" value={form.currency} onChange={set('currency')}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Supplier Tax ID / GST (optional)" htmlFor="ext-taxid">
              <Input id="ext-taxid" value={form.supplierTaxId} onChange={set('supplierTaxId')} placeholder="e.g. 27AABCU9603R1ZM" />
            </Field>
            <Field label="Notes (optional)" htmlFor="ext-notes">
              <Input id="ext-notes" value={form.notes} onChange={set('notes')} placeholder="Review or discrepancy notes" />
            </Field>
          </div>

          <LineItemsEditor
            rows={lineItems}
            onChange={setLineItems}
            products={products}
            currency={form.currency}
            idPrefix="ext-line"
            requireProduct={false}
            showDescription
            quantityMin="0.01"
            quantityStep="any"
          />

          {rejectMode && (
            <div
              className="rounded-lg border p-3 space-y-2.5"
              style={{ borderColor: 'var(--danger-border, var(--border-subtle))', background: 'var(--surface-sunken)' }}
            >
              <Field label="Rejection Reason (optional)" htmlFor="ext-reject-reason">
                <Input
                  id="ext-reject-reason"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Duplicate scan, unreadable PDF, wrong supplier"
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" size="sm" onClick={() => setRejectMode(false)}>
                  Cancel Rejection
                </Button>
                <Button variant="danger" size="sm" loading={submitting} onClick={handleReject}>
                  Confirm Reject
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              {canApprove && !rejectMode && (
                <Button variant="danger" disabled={submitting} onClick={() => setRejectMode(true)}>
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Reject Document
                </Button>
              )}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" loading={submitting} onClick={() => saveExtraction({ approve: false })}>
                Save Draft
              </Button>
              {canApprove && (
                <Button loading={submitting} onClick={() => saveExtraction({ approve: true })}>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  Approve &amp; Create Invoice
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
