import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext.jsx';
import { Card } from '../../components/ui/index.js';

export function AppearanceTab() {
  const { preference, systemScheme, setPreference } = useTheme();
  const options = [
    {
      id: 'system',
      label: `System (currently ${systemScheme})`,
      desc: 'Automatically matches your operating system preference.',
      icon: Monitor,
    },
    {
      id: 'light',
      label: 'Light',
      desc: 'Crisp high-contrast alabaster surfaces for bright workspaces.',
      icon: Sun,
    },
    {
      id: 'dark',
      label: 'Dark',
      desc: 'Deep navy-slate surfaces engineered with matching contrast and clarity.',
      icon: Moon,
    },
  ];

  return (
    <Card className="p-6 max-w-2xl">
      <fieldset className="border-0 p-0 m-0 space-y-3">
        <legend className="text-base font-semibold mb-2">Color Theme</legend>
        <p className="text-xs m-0 mb-4" style={{ color: 'var(--text-muted)' }}>
          Choose how SupplySense renders. Syncs natively with scrollbars, form controls, and browser chrome.
        </p>
        <div className="grid grid-cols-1 gap-3">
          {options.map(({ id, label, desc, icon: Icon }) => {
            const selected = preference === id;
            return (
              <label
                key={id}
                className="flex items-start gap-3 rounded-xl border p-4 cursor-pointer transition-colors"
                style={{
                  borderColor: selected ? 'var(--brand)' : 'var(--border-subtle)',
                  background: selected ? 'var(--brand-soft)' : 'var(--bg-surface)',
                }}
              >
                <input type="radio" name="color-scheme-pref" value={id} checked={selected} onChange={() => setPreference(id)} className="mt-1" />
                <Icon className="h-5 w-5 shrink-0 mt-0.5" style={{ color: selected ? 'var(--brand-soft-text)' : 'var(--text-muted)' }} aria-hidden="true" />
                <div>
                  <span className="block text-sm font-semibold" style={{ color: selected ? 'var(--brand-soft-text)' : 'var(--text-primary)' }}>{label}</span>
                  <span className="block text-xs mt-0.5" style={{ color: selected ? 'var(--brand-soft-text)' : 'var(--text-muted)' }}>{desc}</span>
                </div>
              </label>
            );
          })}
        </div>
      </fieldset>
    </Card>
  );
}
