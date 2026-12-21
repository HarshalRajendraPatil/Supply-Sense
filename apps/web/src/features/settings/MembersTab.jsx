import { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { MEMBER_STATUSES, PERMISSIONS, ROLES } from '@supplysense/contracts';
import { orgApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { humanizeLabel } from '../../utils/format.js';
import { Button, DataTable, Field, Input, Modal, Select, StatusBadge } from '../../components/ui/index.js';

export function MembersTab({ members, onChanged }) {
  const { user, can } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', role: 'viewer' });

  const canManage = can(PERMISSIONS.MEMBERS_MANAGE);

  async function handleInvite(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await orgApi.inviteMember(form);
      toast.success(
        res.temporaryPassword
          ? `Member added. Temp password: ${res.temporaryPassword}`
          : 'Member added to organization',
      );
      setOpen(false);
      setForm({ name: '', email: '', role: 'viewer' });
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function updateMember(memberId, patch) {
    try {
      await orgApi.updateMember(memberId, patch);
      toast.success('Member updated');
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setOpen(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Add Member
          </Button>
        </div>
      )}
      <DataTable
        caption="Organization members and RBAC roles"
        columns={[
          { key: 'name', label: 'Name', sortValue: (r) => r.user?.name || '', render: (r) => r.user?.name || '—' },
          { key: 'email', label: 'Email', sortValue: (r) => r.user?.email || '', render: (r) => r.user?.email || '—' },
          {
            key: 'role',
            label: 'Role',
            render: (r) => {
              const isSelf = r.user?.id === user?.id;
              if (!canManage || isSelf) return humanizeLabel(r.role);
              return (
                <Select
                  aria-label={`Role for ${r.user?.email}`}
                  value={r.role}
                  onChange={(e) => updateMember(r.id, { role: e.target.value })}
                  className="min-h-[32px] py-1 text-xs"
                >
                  {ROLES.map((role) => <option key={role} value={role}>{humanizeLabel(role)}</option>)}
                </Select>
              );
            },
          },
          {
            key: 'status',
            label: 'Status',
            render: (r) => {
              const isSelf = r.user?.id === user?.id;
              if (!canManage || isSelf) return <StatusBadge status={r.status} />;
              return (
                <Select
                  aria-label={`Status for ${r.user?.email}`}
                  value={r.status}
                  onChange={(e) => updateMember(r.id, { status: e.target.value })}
                  className="min-h-[32px] py-1 text-xs"
                >
                  {MEMBER_STATUSES.filter((st) => st !== 'invited' || r.status === 'invited').map((st) => (
                    <option key={st} value={st}>{humanizeLabel(st)}</option>
                  ))}
                </Select>
              );
            },
          },
        ]}
        rows={members}
      />
      <Modal open={open} onClose={() => setOpen(false)} title="Add Organization Member">
        <form onSubmit={handleInvite} className="space-y-4">
          <Field label="Full Name" htmlFor="inv-name" required>
            <Input id="inv-name" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} required />
          </Field>
          <Field label="Email" htmlFor="inv-email" required>
            <Input id="inv-email" type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} required />
          </Field>
          <Field label="Role" htmlFor="inv-role">
            <Select id="inv-role" value={form.role} onChange={(e) => setForm((p) => ({ ...p, role: e.target.value }))}>
              {ROLES.map((r) => <option key={r} value={r}>{humanizeLabel(r)}</option>)}
            </Select>
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" loading={submitting}>Add Member</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
