import { Navigate, Route, Routes } from 'react-router';
import FilesPage from '../features/files/FilesPage';
import LoginPage from '../features/identity/LoginPage';
import RequireAuth, { OnlyLoggedOut } from '../features/identity/RequireAuth';
import MusicPage from '../features/music/MusicPage';
import DataDiskGate from './DataDiskGate';
import Layout from './Layout';
import NotFoundPage from './NotFoundPage';

export default function App() {
  return (
    <Routes>
      <Route element={<OnlyLoggedOut />}>
        <Route path="login" element={<LoginPage />} />
      </Route>
      {/* Every page in here needs a login, including new ones. */}
      <Route element={<RequireAuth />}>
        {/* While the data disk is missing, none of these are shown. */}
        <Route element={<DataDiskGate />}>
          <Route element={<Layout />}>
            <Route index element={<Navigate to="/files" replace />} />
            <Route path="files" element={<FilesPage />} />
            <Route path="music" element={<MusicPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  );
}
