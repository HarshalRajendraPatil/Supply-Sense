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

export function App() {
  return (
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
  );
}

export default App;
