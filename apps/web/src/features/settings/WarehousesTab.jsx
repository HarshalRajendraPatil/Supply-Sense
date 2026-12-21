import { useState } from 'react';
import { Archive, Pencil, Plus, RotateCcw } from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { warehousesApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, DataTable, Field, Input, Modal, StatusBadge } from '../../components/ui/index.js';

export function WarehousesTab({ warehouses, showArchived, onToggleShowArchived, onChanged }) {
  const { can } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ name: '', code: '', location: '', capacityUnits: '', isDefault: false });

  function openCreate() {
    setEditing(null);
    setForm({ name: '', code: '', location: '', capacityUnits: '', isDefault: false });
    setOpen(true);
  }

  function openEdit(wh) {
    setEditing(wh);
    setForm({
      name: wh.name || '',
      code: wh.code || '',
      location: wh.location || '',
      capacityUnits: wh.capacityUnits ?? '',
      isDefault: Boolean(wh.isDefault),
    });
    setOpen(true);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        name: form.name,
        code: form.code || undefined,
        location: form.location,
        capacityUnits: form.capacityUnits === '' ? null : Number(form.capacityUnits),
        isDefault: Boolean(form.isDefault),
      };
      if (editing) {
        await warehousesApi.update(editing.id, payload);
        toast.success(`Updated warehouse ${form.name}`);
      } else {
        await warehousesApi.create(payload);
        toast.success('Warehouse created');
      }
      setOpen(false);
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleArchive(wh) {
    try {
      if (wh.status === 'archived') {
        await warehousesApi.update(wh.id, { status: 'active' });
        toast.success(`Restored ${wh.name}`);
      } else {
        await warehousesApi.archive(wh.id);
        toast.success(`Archived ${wh.name}`);
      }
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
          <input type="checkbox" checked={showArchived} onChange={(e) => onToggleShowArchived(e.target.checked)} />
          Show archived warehouses
        </label>
        {can(PERMISSIONS.WAREHOUSES_WRITE) && (
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Warehouse
          </Button>
        )}
      </div>

      <DataTable
        caption="Organization warehouses"
        columns={[
          { key: 'code', label: 'Code', render: (r) => <span className="font-mono-data text-xs font-semibold">{r.code}</span> },
          { key: 'name', label: 'Name', render: (r) => <span>{r.name}{r.isDefault ? ' (Default)' : ''}</span> },
          { key: 'location', label: 'Location', render: (r) => r.location || '—' },
          { key: 'capacityUnits', label: 'Capacity (Units)', align: 'right', render: (r) => r.capacityUnits ?? 'Unlimited' },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (r) =>
              can(PERMISSIONS.WAREHOUSES_WRITE) ? (
                <div className="inline-flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => openEdit(r)} aria-label={`Edit ${r.name}`}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => toggleArchive(r)} aria-label={r.status === 'archived' ? `Restore ${r.name}` : `Archive ${r.name}`}>
                    {r.status === 'archived' ? <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> : <Archive className="h-3.5 w-3.5" aria-hidden="true" />}
                  </Button>
                </div>
              ) : '—',
          },
        ]}
        rows={warehouses}
      />

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? `Edit Warehouse: ${editing.code}` : 'Add Warehouse'}>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Warehouse Name" htmlFor="wh-name" required>
              <Input id="wh-name" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
            </Field>
            <Field label="Code" htmlFor="wh-code">
              <Input id="wh-code" value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))} placeholder="PUNE-01" />
            </Field>
          </div>
          <Field label="Location" htmlFor="wh-loc">
            <Input id="wh-loc" value={form.location} onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))} />
          </Field>
          <Field label="Capacity (units)" htmlFor="wh-cap">
            <Input id="wh-cap" type="number" min="0" step="1" value={form.capacityUnits} onChange={(e) => setForm((p) => ({ ...p, capacityUnits: e.target.value }))} />
          </Field>
          <div className="flex items-center gap-2">
            <input id="wh-def" type="checkbox" checked={form.isDefault} onChange={(e) => setForm((p) => ({ ...p, isDefault: e.target.checked }))} />
            <label htmlFor="wh-def" className="text-sm">Set as default warehouse</label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" loading={submitting}>{editing ? 'Save Changes' : 'Save Warehouse'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
