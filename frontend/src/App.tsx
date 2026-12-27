import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { NetZeroProvider } from './context/NetZeroContext';
import { AppShell } from './components/AppShell';

// Each page is its own chunk. The 3D engine is only reachable from the landing page.
const LandingPage = lazy(() => import('./pages/LandingPage'));
const NetworkPage = lazy(() => import('./pages/NetworkPage'));
const InvoicesPage = lazy(() => import('./pages/InvoicesPage'));
const AgentPage = lazy(() => import('./pages/AgentPage'));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage'));
const SettlementsPage = lazy(() => import('./pages/SettlementsPage'));
const SimulatorPage = lazy(() => import('./pages/SimulatorPage'));
const AuditPage = lazy(() => import('./pages/AuditPage'));

const Workspace: React.FC = () => (
  <NetZeroProvider>
    <AppShell />
  </NetZeroProvider>
);

export const App: React.FC = () => (
  <BrowserRouter>
    <Suspense fallback={<div className="min-h-dvh bg-white" />}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route element={<Workspace />}>
          <Route path="/network" element={<NetworkPage />} />
          <Route path="/invoices" element={<InvoicesPage />} />
          <Route path="/agent" element={<AgentPage />} />
          <Route path="/approvals" element={<ApprovalsPage />} />
          <Route path="/settlements" element={<SettlementsPage />} />
          <Route path="/simulator" element={<SimulatorPage />} />
          <Route path="/audit" element={<AuditPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  </BrowserRouter>
);

export default App;
