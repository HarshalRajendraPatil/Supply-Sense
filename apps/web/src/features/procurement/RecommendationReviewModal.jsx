import { useEffect, useState } from 'react';
import { Check, Clock, Pencil, X } from 'lucide-react';
import { PERMISSIONS } from '@supplysense/contracts';
import { procurementApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { formatCurrency, formatDate } from '../../utils/format.js';
import { Button, Card, Field, Input, Modal, Select, StatusBadge, Textarea } from '../../components/ui/index.js';

export function RecommendationReviewModal({ selected, suppliers = [], onClose, onUpdated }) {
  const { organization, can } = useAuth();
  const toast = useToast();
  const [comments, setComments] = useState('');
  const [createDraftPo, setCreateDraftPo] = useState(true);
  const [modifyMode, setModifyMode] = useState(false);
  const [modForm, setModForm] = useState({ recommendedQuantity: '', supplierId: '', recommendedOrderDate: '' });
  const [submitting, setSubmitting] = useState(false);

  const rec = selected?.recommendation;
  const canDecide =
    rec && can(PERMISSIONS.RECOMMENDATIONS_APPROVE) && ['draft', 'modified', 'deferred'].includes(rec.status);

  useEffect(() => {
    if (!rec) return;
    setModifyMode(false);
    setCreateDraftPo(true);
    setComments('');
    setModForm({
      recommendedQuantity: String(rec.recommendedQuantity || ''),
      supplierId: rec.supplier?.id || rec.supplierId?._id || rec.supplierId || '',
      recommendedOrderDate: rec.recommendedOrderDate
        ? new Date(rec.recommendedOrderDate).toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10),
    });
  }, [rec]);

  async function decide(action) {
    if (!rec) return;
    setSubmitting(true);
    try {
      const res = await procurementApi.decideRecommendation(rec.id, action, {
        comments,
        createDraftPurchaseOrder: action === 'approve' && createDraftPo,
      });
      const labelMap = { approve: 'approved', reject: 'rejected', defer: 'deferred' };
      const poSuffix = res?.draftPurchaseOrder?.orderNumber
        ? ` — created draft PO ${res.draftPurchaseOrder.orderNumber}`
        : '';
      toast.success(`Recommendation ${labelMap[action] || action}${poSuffix}`);
      onClose();
      onUpdated?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function saveModification(e) {
    e.preventDefault();
    if (!rec) return;
    setSubmitting(true);
    try {
      await procurementApi.modifyRecommendation(rec.id, {
        recommendedQuantity: Number(modForm.recommendedQuantity),
        supplierId: modForm.supplierId,
        recommendedOrderDate: modForm.recommendedOrderDate || undefined,
        comments: comments || 'Modified quantity / supplier before approval',
      });
      toast.success('Recommendation modified & recorded in audit history');
      onClose();
      onUpdated?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const offerSupplierIds = new Set(
    (selected?.alternativeOffers || []).map((o) => o.supplier?.id).filter(Boolean),
  );
  const selectableSuppliers = suppliers.filter(
    (s) => s.status !== 'archived' || offerSupplierIds.has(s.id),
  );

  return (
    <Modal open={Boolean(selected)} onClose={onClose} title="Review Procurement Recommendation" size="lg">
      {rec && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>SKU</p>
              <p className="font-mono-data text-sm font-semibold m-0">{rec.product?.sku}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Recommended Qty</p>
              <p className="text-lg font-semibold m-0 tabular-nums">{rec.recommendedQuantity}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0" style={{ color: 'var(--text-muted)' }}>Estimated Cost</p>
              <p className="font-mono-data text-sm font-semibold m-0">{formatCurrency(rec.estimatedCostMinor, rec.currency)}</p>
            </Card>
            <Card className="p-3">
              <p className="text-xs m-0 mb-1" style={{ color: 'var(--text-muted)' }}>Status</p>
              <StatusBadge status={rec.status} />
            </Card>
          </div>

          <Card className="p-4" style={{ background: 'var(--bg-subtle)' }}>
            <p className="text-xs font-semibold uppercase tracking-wide m-0 mb-1" style={{ color: 'var(--text-muted)' }}>
              Rationale &amp; Supporting Inputs
            </p>
            <p className="text-sm m-0">{rec.rationale}</p>
          </Card>

          {canDecide && !modifyMode && (
            <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <Field label="Reviewer comments" htmlFor="rec-comments">
                <Textarea id="rec-comments" rows={2} value={comments} onChange={(e) => setComments(e.target.value)} placeholder="Optional note stored in the approval audit trail" />
              </Field>
              <div className="flex items-center gap-2">
                <input id="rec-create-po" type="checkbox" checked={createDraftPo} onChange={(e) => setCreateDraftPo(e.target.checked)} />
                <label htmlFor="rec-create-po" className="text-sm">Automatically generate a Draft Purchase Order upon approval</label>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <Button variant="secondary" onClick={() => setModifyMode(true)}>
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  Modify Qty / Supplier
                </Button>
                <div className="flex flex-wrap gap-2">
                  <Button variant="danger" loading={submitting} onClick={() => decide('reject')}>
                    <X className="h-4 w-4" aria-hidden="true" /> Reject
                  </Button>
                  <Button variant="secondary" loading={submitting} onClick={() => decide('defer')}>
                    <Clock className="h-4 w-4" aria-hidden="true" /> Defer
                  </Button>
                  <Button loading={submitting} onClick={() => decide('approve')}>
                    <Check className="h-4 w-4" aria-hidden="true" /> Approve
                  </Button>
                </div>
              </div>
            </div>
          )}

          {canDecide && modifyMode && (
            <form onSubmit={saveModification} className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <h2 className="text-sm font-semibold m-0">Modify Draft Recommendation</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label="New Quantity" htmlFor="mod-qty" required>
                  <Input id="mod-qty" type="number" min="1" step="1" value={modForm.recommendedQuantity} onChange={(e) => setModForm((p) => ({ ...p, recommendedQuantity: e.target.value }))} required />
                </Field>
                <Field label="Supplier" htmlFor="mod-sup" required>
                  <Select id="mod-sup" value={modForm.supplierId} onChange={(e) => setModForm((p) => ({ ...p, supplierId: e.target.value }))} required>
                    {selectableSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}{offerSupplierIds.has(s.id) ? ' (linked offer)' : ''}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Order Date" htmlFor="mod-date">
                  <Input id="mod-date" type="date" value={modForm.recommendedOrderDate} onChange={(e) => setModForm((p) => ({ ...p, recommendedOrderDate: e.target.value }))} />
                </Field>
              </div>
              <Field label="Reason for change" htmlFor="mod-comments">
                <Textarea id="mod-comments" rows={2} value={comments} onChange={(e) => setComments(e.target.value)} placeholder="Explain quantity or supplier adjustment" />
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setModifyMode(false)}>Cancel</Button>
                <Button type="submit" loading={submitting}>Save Modification</Button>
              </div>
            </form>
          )}

          {selected.approvals?.length > 0 && (
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wide mb-2" style={{ color: 'var(--text-muted)' }}>
                Approval History
              </h2>
              <ul className="list-none p-0 m-0 space-y-2">
                {selected.approvals.map((a) => (
                  <li key={a.id} className="rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-3" style={{ borderColor: 'var(--border-subtle)' }}>
                    <span><strong>{a.user?.name || 'User'}</strong> · {a.decision}{a.comments ? ` — "${a.comments}"` : ''}</span>
                    <span style={{ color: 'var(--text-muted)' }}>{formatDate(a.createdAt, organization?.timezone)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
