import { Component } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { ProtectedRoute } from './components/layout/ProtectedRoute.jsx';
import { AppShell } from './components/layout/AppShell.jsx';
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
} from './features/auth/AuthPages.jsx';
import { OverviewPage } from './features/dashboard/OverviewPage.jsx';
import { InventoryPage } from './features/inventory/InventoryPage.jsx';
import { ProductsPage } from './features/products/ProductsPage.jsx';
import { SuppliersPage } from './features/suppliers/SuppliersPage.jsx';
import { ProcurementPage } from './features/procurement/ProcurementPage.jsx';
import { DocumentsPage } from './features/documents/DocumentsPage.jsx';
import {
  AssistantPage,
  ForecastingPage,
  PriceIntelligencePage,
  SimulationsPage,
} from './features/intelligence/IntelligencePages.jsx';
import { JobsPage } from './features/jobs/JobsPage.jsx';
import { NotificationsPage } from './features/notifications/NotificationsPage.jsx';
import { SettingsPage } from './features/settings/SettingsPage.jsx';

class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6" style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)' }}>
          <div className="ss-card p-6 max-w-md space-y-3 text-center">
            <h1 className="text-lg font-semibold m-0">Something went wrong</h1>
            <p className="text-sm m-0" style={{ color: 'var(--text-muted)' }}>{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.assign('/')}
              className="rounded-lg px-4 py-2 text-sm font-medium border-0 cursor-pointer"
              style={{ background: 'var(--brand)', color: 'var(--brand-text)' }}
            >
              Reload SupplySense
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <AppErrorBoundary>
      <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />

              <Route element={<ProtectedRoute />}>
                <Route element={<AppShell />}>
                  <Route index element={<OverviewPage />} />
                  <Route path="inventory" element={<InventoryPage />} />
                  <Route path="products" element={<ProductsPage />} />
                  <Route path="forecasting" element={<ForecastingPage />} />
                  <Route path="suppliers" element={<SuppliersPage />} />
                  <Route path="suppliers/:id" element={<SuppliersPage />} />
                  <Route path="anomalies" element={<PriceIntelligencePage />} />
                  <Route path="procurement" element={<ProcurementPage />} />
                  <Route path="documents" element={<DocumentsPage />} />
                  <Route path="simulations" element={<SimulationsPage />} />
                  <Route path="assistant" element={<AssistantPage />} />
                  <Route path="jobs" element={<JobsPage />} />
                  <Route path="notifications" element={<NotificationsPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                </Route>
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
    </AppErrorBoundary>
  );
}

export default App;
