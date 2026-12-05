import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

export interface NavItem {
  to: string;
  label: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Overview' },
  { to: '/inventory', label: 'Inventory' },
  { to: '/forecasting', label: 'Forecasting' },
  { to: '/suppliers', label: 'Suppliers' },
  { to: '/anomalies', label: 'Price Intelligence' },
  { to: '/recommendations', label: 'Recommendations' },
  { to: '/documents', label: 'Documents' },
  { to: '/assistant', label: 'Assistant' },
  { to: '/settings', label: 'Settings' },
];

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh grid-cols-1 md:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="border-b border-slate-200 bg-slate-950 text-slate-100 md:border-e md:border-b-0">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <p className="text-base font-semibold tracking-tight text-white">SupplySense</p>
            <p className="text-xs text-slate-400">Procurement Intelligence</p>
          </div>
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
            Phase 0
          </span>
        </div>

        <nav aria-label="Primary navigation" className="p-3">
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    [
                      'block rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-300 hover:bg-slate-900 hover:text-white',
                    ].join(' ')
                  }
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <div className="flex min-w-0 flex-col bg-slate-50">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
          <h1 className="text-lg font-semibold text-slate-900">
            AI Procurement &amp; Supplier Risk Workspace
          </h1>
          <span className="text-xs font-medium text-slate-500">
            Modular Monolith + Internal Python AI
          </span>
        </header>

        <main className="min-w-0 flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
