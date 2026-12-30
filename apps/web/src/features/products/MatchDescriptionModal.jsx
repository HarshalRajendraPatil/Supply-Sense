import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { PRODUCT_UNITS } from '@supplysense/contracts';
import { productsApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';

const INITIAL_QUERY = {
  description: '',
  sku: '',
  brand: '',
  modelNumber: '',
  baseUnit: '',
  packQuantity: '',
};

export function MatchDescriptionModal({ open, onClose, onMatched }) {
  const toast = useToast();
  const [query, setQuery] = useState(INITIAL_QUERY);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        description: query.description.trim(),
        ...(query.sku.trim() ? { sku: query.sku.trim() } : {}),
        ...(query.brand.trim() ? { brand: query.brand.trim() } : {}),
        ...(query.modelNumber.trim() ? { modelNumber: query.modelNumber.trim() } : {}),
        ...(query.baseUnit ? { baseUnit: query.baseUnit } : {}),
        ...(query.packQuantity ? { packQuantity: Number(query.packQuantity) } : {}),
      };
      const res = await productsApi.match(payload);
      const engineLabel =
        res.matchingEngine === 'hybrid_minilm_v2_and_attributes'
          ? 'all-MiniLM-L6-v2 hybrid'
          : 'deterministic fallback';
      toast.success(`Found ${res.candidates?.length || 0} candidate match(es) via ${engineLabel}`);
      setQuery(INITIAL_QUERY);
      onClose();
      onMatched?.(res);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Match Supplier Product Description">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs m-0 flex items-start gap-1.5" style={{ color: 'var(--text-muted)' }}>
          <Sparkles className="h-3.5 w-3.5 shrink-0 mt-0.5" style={{ color: 'var(--brand)' }} aria-hidden="true" />
          <span>
            Uses <strong style={{ color: 'var(--text-secondary)' }}>all-MiniLM-L6-v2</strong> semantic embeddings blended with token overlap and hard conflict checks for model codes, units, and numeric ratings (e.g. voltage, pipe size, IP rating).
          </span>
        </p>
        <Field label="Supplier product description" htmlFor="m-desc" required>
          <Input
            id="m-desc"
            value={query.description}
            onChange={(e) => setQuery((p) => ({ ...p, description: e.target.value }))}
            placeholder="e.g. Rubber Hand Protection Gloves XL [Pk/10]"
            required
          />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Brand (optional)" htmlFor="m-brand">
            <Input
              id="m-brand"
              value={query.brand}
              onChange={(e) => setQuery((p) => ({ ...p, brand: e.target.value }))}
              placeholder="e.g. VoltCore"
            />
          </Field>
          <Field label="Model Number (optional)" htmlFor="m-model">
            <Input
              id="m-model"
              value={query.modelNumber}
              onChange={(e) => setQuery((p) => ({ ...p, modelNumber: e.target.value }))}
              placeholder="e.g. VO-ELC500STD"
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Unit (optional)" htmlFor="m-unit" hint="Catches pcs vs roll conflicts">
            <Select
              id="m-unit"
              value={query.baseUnit}
              onChange={(e) => setQuery((p) => ({ ...p, baseUnit: e.target.value }))}
            >
              <option value="">Any unit</option>
              {PRODUCT_UNITS.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </Select>
          </Field>
          <Field label="Vendor SKU (optional)" htmlFor="m-sku">
            <Input
              id="m-sku"
              value={query.sku}
              onChange={(e) => setQuery((p) => ({ ...p, sku: e.target.value }))}
              placeholder="e.g. GLV-NIT-XL"
            />
          </Field>
          <Field label="Pack Qty (optional)" htmlFor="m-pack">
            <Input
              id="m-pack"
              type="number"
              min="1"
              step="1"
              value={query.packQuantity}
              onChange={(e) => setQuery((p) => ({ ...p, packQuantity: e.target.value }))}
              placeholder="e.g. 10"
            />
          </Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={submitting}>Find Candidates</Button>
        </div>
      </form>
    </Modal>
  );
}
