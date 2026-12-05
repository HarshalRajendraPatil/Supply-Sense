import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from '../components/AppShell';
import { PlaceholderPage } from '../components/PlaceholderPage';
import { DashboardPage } from '../features/dashboard/DashboardPage';

export function AppRoutes() {
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/inventory" element={<PlaceholderPage title="Inventory" phase="Phase 5" />} />
        <Route
          path="/forecasting"
          element={<PlaceholderPage title="Demand Forecasting" phase="Phase 5" />}
        />
        <Route
          path="/suppliers"
          element={<PlaceholderPage title="Supplier Intelligence" phase="Phase 1 / 6" />}
        />
        <Route
          path="/anomalies"
          element={<PlaceholderPage title="Price Intelligence" phase="Phase 6" />}
        />
        <Route
          path="/recommendations"
          element={<PlaceholderPage title="Procurement Recommendations" phase="Phase 7" />}
        />
        <Route
          path="/documents"
          element={<PlaceholderPage title="Document Management" phase="Phase 4" />}
        />
        <Route
          path="/assistant"
          element={<PlaceholderPage title="AI Procurement Assistant" phase="Phase 9 (Optional)" />}
        />
        <Route
          path="/settings"
          element={<PlaceholderPage title="Organization Settings" phase="Phase 1" />}
        />
      </Routes>
    </AppShell>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
