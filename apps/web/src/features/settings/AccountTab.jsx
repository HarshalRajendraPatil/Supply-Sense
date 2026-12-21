import { useEffect, useState } from 'react';
import { usersApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { Button, Card, Field, Input } from '../../components/ui/index.js';

const PREF_LABELS = [
  ['lowStock', 'Low & critical stock alerts'],
  ['priceAnomaly', 'Price anomaly alerts'],
  ['supplierRisk', 'Supplier late-delivery risk alerts'],
  ['documentEvents', 'Document review & failure alerts'],
  ['recommendations', 'Pending purchase recommendation alerts'],
  ['inApp', 'In-app notifications'],
  ['email', 'Email notifications (delivered via background notifications queue)'],
];

export function AccountTab() {
  const { user, refreshMe, clearSession } = useAuth();
  const toast = useToast();
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [name, setName] = useState(user?.name || '');
  const [prefs, setPrefs] = useState({
    lowStock: true,
    priceAnomaly: true,
    supplierRisk: true,
    documentEvents: true,
    recommendations: true,
    inApp: true,
    email: false,
    ...(user?.notificationPreferences || {}),
  });
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });

  useEffect(() => {
    if (!user) return;
    setName(user.name || '');
    setPrefs({
      lowStock: true,
      priceAnomaly: true,
      supplierRisk: true,
      documentEvents: true,
      recommendations: true,
      inApp: true,
      email: false,
      ...(user.notificationPreferences || {}),
    });
  }, [user]);

  async function saveProfile(e) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await usersApi.updateProfile({ name, notificationPreferences: prefs });
      await refreshMe();
      toast.success('Profile and notification preferences saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingProfile(false);
    }
  }

  async function handlePassword(e) {
    e.preventDefault();
    setSavingPassword(true);
    try {
      const res = await usersApi.changePassword(pwForm);
      setPwForm({ currentPassword: '', newPassword: '' });
      if (res?.sessionRevoked) {
        toast.success('Password updated. Please sign in again with your new password.');
        clearSession();
      } else {
        toast.success('Password updated successfully');
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="space-y-6 max-w-xl">
      <Card className="p-6">
        <form onSubmit={saveProfile} className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold m-0">Profile &amp; Notification Preferences</h2>
            <p className="text-xs m-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>{user?.email}</p>
          </div>
          <Field label="Display Name" htmlFor="prof-name" required>
            <Input id="prof-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <fieldset className="border rounded-lg p-3.5 space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <legend className="text-xs font-semibold px-1" style={{ color: 'var(--text-secondary)' }}>Alert Preferences</legend>
            {PREF_LABELS.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2.5 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(prefs[key])}
                  onChange={(e) => setPrefs((p) => ({ ...p, [key]: e.target.checked }))}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <Button type="submit" loading={savingProfile}>Save Preferences</Button>
        </form>
      </Card>

      <Card className="p-6">
        <form onSubmit={handlePassword} className="space-y-4">
          <h2 className="text-sm font-semibold m-0">Change Password</h2>
          <Field label="Current Password" htmlFor="cp-cur" required>
            <Input id="cp-cur" type="password" value={pwForm.currentPassword} onChange={(e) => setPwForm((p) => ({ ...p, currentPassword: e.target.value }))} required />
          </Field>
          <Field label="New Password" htmlFor="cp-new" hint="At least 8 characters with uppercase, lowercase, and a number." required>
            <Input id="cp-new" type="password" minLength={8} value={pwForm.newPassword} onChange={(e) => setPwForm((p) => ({ ...p, newPassword: e.target.value }))} required />
          </Field>
          <Button type="submit" loading={savingPassword}>Update Password</Button>
        </form>
      </Card>
    </div>
  );
}
