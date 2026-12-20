import { useState } from 'react';
import { productsApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal } from '../../components/ui/index.js';

export function MatchDescriptionModal({ open, onClose, onMatched }) {
  const toast = useToast();
  const [query, setQuery] = useState({ description: '', brand: '', modelNumber: '' });
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await productsApi.match(query);
      toast.success(`Found ${res.candidates?.length || 0} candidate match(es)`);
      setQuery({ description: '', brand: '', modelNumber: '' });
      onClose();
      onMatched?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Match Supplier Product Description">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Supplier product description" htmlFor="m-desc" required>
          <Input id="m-desc" value={query.description} onChange={(e) => setQuery((p) => ({ ...p, description: e.target.value }))} placeholder="e.g. Sensor X500 Industrial Pack" required />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Brand (optional)" htmlFor="m-brand">
            <Input id="m-brand" value={query.brand} onChange={(e) => setQuery((p) => ({ ...p, brand: e.target.value }))} />
          </Field>
          <Field label="Model Number (optional)" htmlFor="m-model">
            <Input id="m-model" value={query.modelNumber} onChange={(e) => setQuery((p) => ({ ...p, modelNumber: e.target.value }))} />
          </Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>Find Candidates</Button>
        </div>
      </form>
    </Modal>
  );
}
