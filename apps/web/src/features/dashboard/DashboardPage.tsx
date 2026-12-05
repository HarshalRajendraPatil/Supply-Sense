import { getApiBaseUrl, useApiHealth } from '../../hooks/useApiHealth';

export function DashboardPage() {
  const health = useApiHealth();

  return (
    <section className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="text-base font-semibold text-slate-900">Platform Bootstrap Status</h2>
        <p className="mt-1 text-sm text-slate-600">
          Phase 0 skeleton workspace verifying NestJS API connectivity, local Docker backing
          services, and typed Node–Python OpenAPI contracts.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              NestJS API Target
            </p>
            <p className="mt-1 truncate font-mono text-xs text-slate-800">{getApiBaseUrl()}</p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              API Health Status
            </p>
            {health.kind === 'loading' && (
              <p className="mt-1 text-sm font-medium text-slate-600">Checking API...</p>
            )}
            {health.kind === 'healthy' && (
              <p className="mt-1 text-sm font-semibold text-emerald-700">
                {health.data.status.toUpperCase()} ({health.data.environment})
              </p>
            )}
            {health.kind === 'error' && (
              <p className="mt-1 text-sm font-medium text-amber-700">Offline ({health.message})</p>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Architecture Boundary
            </p>
            <p className="mt-1 text-sm font-medium text-slate-800">
              Frontend communicates exclusively with NestJS API
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
