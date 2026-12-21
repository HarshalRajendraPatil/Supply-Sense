import { useEffect, useState } from 'react';
import { inventoryApi } from '../../api/endpoints.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Field, Input, Modal, Select } from '../../components/ui/index.js';

export function ImportDataModal({ open, onClose, onSuccess }) {
  const toast = useToast();
  const [mode, setMode] = useState('inventory');
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setFile(null);
      setResult(null);
    }
  }, [open]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!file) return;
    setSubmitting(true);
    setResult(null);
    try {
      const res = await inventoryApi.importFile(file, mode);
      setResult(res);
      toast.success(`Imported ${res.imported} row(s), skipped ${res.skipped}`);
      onSuccess?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Import CSV or XLSX Data">
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Dataset type" htmlFor="imp-type">
          <Select
            id="imp-type"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              setFile(null);
              setResult(null);
            }}
          >
            <option value="inventory">Inventory Movements (sku, warehouse_code, quantity, movement_type)</option>
            <option value="sales">Sales History (sku, warehouse_code, date, quantity_sold, availability_status)</option>
          </Select>
        </Field>
        <Field label="File (.csv or .xlsx)" htmlFor="imp-file" required>
          <Input id="imp-file" type="file" accept=".csv,.xlsx" onChange={(e) => setFile(e.target.files?.[0] || null)} required />
        </Field>
        {result && (
          <div className="rounded-lg border p-3 text-xs space-y-1" style={{ background: 'var(--bg-subtle)', borderColor: 'var(--border)' }}>
            <p className="font-semibold m-0">
              Total: {result.totalRows} · Imported: {result.imported} · Skipped: {result.skipped}
            </p>
            {result.errors?.slice(0, 5).map((err, i) => (
              <p key={i} className="m-0" style={{ color: 'var(--danger-text)' }}>
                Row {err.row}: {err.message}
              </p>
            ))}
            {result.errors?.length > 5 && (
              <p className="m-0 italic" style={{ color: 'var(--text-muted)' }}>
                + {result.errors.length - 5} more row error(s)
              </p>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button type="submit" loading={submitting}>Upload &amp; Import</Button>
        </div>
      </form>
    </Modal>
  );
}
