import { HashRouter, Navigate, Route, Routes } from 'react-router';
import { useApp } from './app/context';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Jobs } from './pages/Jobs';
import { ImportJob } from './pages/ImportJob';
import { Tracker } from './pages/Tracker';
import { ProfilePage } from './pages/Profile';
import { PreferencesPage } from './pages/Preferences';
import { SearchLinks } from './pages/SearchLinks';
import { phase2Routes } from './phase2';
import { phase3Routes } from './phase3/routes';
import { phase5Routes } from './phase5/routes';

export function AppRoutes() {
  const { session } = useApp();
  if (!session) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="jobs" element={<Jobs key="all" />} />
        <Route path="saved" element={<Jobs key="saved" savedOnly />} />
        <Route path="import" element={<ImportJob />} />
        <Route path="tracker" element={<Tracker />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="preferences" element={<PreferencesPage />} />
        <Route path="search-links" element={<SearchLinks />} />
        {[...phase2Routes, ...phase3Routes, ...phase5Routes].map((r) => (
          <Route key={r.path} path={r.path} element={r.element} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <HashRouter>
      <AppRoutes />
    </HashRouter>
  );
}
