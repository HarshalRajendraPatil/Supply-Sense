import { useEffect, useState } from 'react';
import { CURRENCIES, PERMISSIONS } from '@supplysense/contracts';
import { fromMinorUnits, toMinorUnits } from '@supplysense/utils';
import { orgApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Card, Field, Input, Select } from '../../components/ui/index.js';

export function OrganizationTab() {
  const { organization, can, refreshMe } = useAuth();
  const toast = useToast();
  const [submitting, setSubmitting] = useState(false);
  const defaultCurrency = organization?.defaultCurrency || 'INR';
  const [form, setForm] = useState({
    name: organization?.name || '',
    defaultCurrency,
    timezone: organization?.timezone || 'Asia/Kolkata',
    lateDeliveryGraceDays: organization?.settings?.lateDeliveryGraceDays ?? 0,
    monthlyBudgetMajor:
      organization?.settings?.monthlyBudgetMinor !== null &&
      organization?.settings?.monthlyBudgetMinor !== undefined
        ? String(fromMinorUnits(organization.settings.monthlyBudgetMinor, defaultCurrency))
        : '',
    lowMax: organization?.settings?.riskThresholds?.lowMax ?? 0.2,
    mediumMax: organization?.settings?.riskThresholds?.mediumMax ?? 0.5,
  });

  useEffect(() => {
    if (!organization) return;
    const cur = organization.defaultCurrency || 'INR';
    setForm({
      name: organization.name || '',
      defaultCurrency: cur,
      timezone: organization.timezone || 'Asia/Kolkata',
      lateDeliveryGraceDays: organization.settings?.lateDeliveryGraceDays ?? 0,
      monthlyBudgetMajor:
        organization.settings?.monthlyBudgetMinor !== null &&
        organization.settings?.monthlyBudgetMinor !== undefined
          ? String(fromMinorUnits(organization.settings.monthlyBudgetMinor, cur))
          : '',
      lowMax: organization.settings?.riskThresholds?.lowMax ?? 0.2,
      mediumMax: organization.settings?.riskThresholds?.mediumMax ?? 0.5,
    });
  }, [organization]);

  async function save(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await orgApi.updateCurrent({
        name: form.name,
        defaultCurrency: form.defaultCurrency,
        timezone: form.timezone,
        settings: {
          lateDeliveryGraceDays: Number(form.lateDeliveryGraceDays || 0),
          monthlyBudgetMinor:
            form.monthlyBudgetMajor === '' ? null : toMinorUnits(form.monthlyBudgetMajor, form.defaultCurrency),
          riskThresholds: {
            lowMax: Number(form.lowMax),
            mediumMax: Number(form.mediumMax),
          },
        },
      });
      await refreshMe();
      toast.success('Organization settings saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const editable = can(PERMISSIONS.ORG_UPDATE);

  return (
    <Card className="p-6 max-w-xl">
      <form onSubmit={save} className="space-y-4">
        <Field label="Organization Name" htmlFor="org-name" required>
          <Input id="org-name" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} disabled={!editable} required />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Default Currency" htmlFor="org-cur">
            <Select id="org-cur" value={form.defaultCurrency} onChange={(e) => setForm((p) => ({ ...p, defaultCurrency: e.target.value }))} disabled={!editable}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Timezone" htmlFor="org-tz">
            <Input id="org-tz" value={form.timezone} onChange={(e) => setForm((p) => ({ ...p, timezone: e.target.value }))} disabled={!editable} />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Late Delivery Grace Period (days)" htmlFor="org-grace" hint="Days forgiven before marking late.">
            <Input id="org-grace" type="number" min="0" max="30" value={form.lateDeliveryGraceDays} onChange={(e) => setForm((p) => ({ ...p, lateDeliveryGraceDays: e.target.value }))} disabled={!editable} />
          </Field>
          <Field label="Monthly Budget" htmlFor="org-budget" hint="Optional purchasing cap.">
            <Input id="org-budget" type="number" step={form.defaultCurrency === 'JPY' ? '1' : '0.01'} min="0" value={form.monthlyBudgetMajor} onChange={(e) => setForm((p) => ({ ...p, monthlyBudgetMajor: e.target.value }))} disabled={!editable} placeholder="No cap" />
          </Field>
        </div>
        <fieldset className="border rounded-lg p-3 space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
          <legend className="text-xs font-semibold px-1" style={{ color: 'var(--text-secondary)' }}>
            Supplier Delivery Risk Thresholds (Late Rate 0.0 – 1.0)
          </legend>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Low Risk Max" htmlFor="org-lowmax">
              <Input id="org-lowmax" type="number" step="0.05" min="0" max="0.95" value={form.lowMax} onChange={(e) => setForm((p) => ({ ...p, lowMax: e.target.value }))} disabled={!editable} />
            </Field>
            <Field label="Medium Risk Max" htmlFor="org-medmax">
              <Input id="org-medmax" type="number" step="0.05" min="0.05" max="1" value={form.mediumMax} onChange={(e) => setForm((p) => ({ ...p, mediumMax: e.target.value }))} disabled={!editable} />
            </Field>
          </div>
        </fieldset>
        {editable && <Button type="submit" loading={submitting}>Save Organization</Button>}
      </form>
    </Card>
  );
}
