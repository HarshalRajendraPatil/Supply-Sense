import { useState } from 'react';
import { GitMerge } from 'lucide-react';
import { productsApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';

/**
 * Transactional duplicate-product merger (PRD FR-014).
 */
export function MergeProductsModal({ open, onClose, products, onSuccess }) {
  const toast = useToast();
  const [sourceProductId, setSourceProductId] = useState('');
  const [targetProductId, setTargetProductId] = useState('');
  const [reason, setReason] = useState('Duplicate canonical SKU consolidation');
  const [submitting, setSubmitting] = useState(false);

  const activeProducts = products.filter((p) => p.status === 'active');

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await productsApi.merge({ sourceProductId, targetProductId, reason });
      toast.success(`Merged ${res.merged.sourceSku} into ${res.merged.targetSku}`);
      setSourceProductId('');
      setTargetProductId('');
      onClose();
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Merge Duplicate Products">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>
          Moves all supplier offers and warehouse stock balances from the duplicate SKU into the target SKU, archives the duplicate, and records the action in the audit log inside one MongoDB transaction.
        </p>
        <Field label="Duplicate SKU to Merge & Archive (Source)" htmlFor="mg-src" required>
          <Select
            id="mg-src"
            value={sourceProductId}
            onChange={(e) => {
              const nextSrc = e.target.value;
              setSourceProductId(nextSrc);
              if (nextSrc === targetProductId) setTargetProductId('');
            }}
            required
          >
            <option value="">Select source product...</option>
            {activeProducts.map((p) => (
              <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>
            ))}
          </Select>
        </Field>
        <Field label="Keep This Canonical SKU (Target)" htmlFor="mg-tgt" required>
          <Select id="mg-tgt" value={targetProductId} onChange={(e) => setTargetProductId(e.target.value)} required>
            <option value="">Select target product...</option>
            {activeProducts
              .filter((p) => p.id !== sourceProductId)
              .map((p) => (
                <option key={p.id} value={p.id}>{p.sku} — {p.canonicalName}</option>
              ))}
          </Select>
        </Field>
        <Field label="Audit Reason" htmlFor="mg-reason" required>
          <Input id="mg-reason" value={reason} onChange={(e) => setReason(e.target.value)} required />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="danger" loading={submitting}>
            <GitMerge className="h-4 w-4" aria-hidden="true" />
            Merge Products
          </Button>
        </div>
      </form>
    </Modal>
  );
}
