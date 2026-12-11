import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { LandingPage } from './incident/pages/LandingPage';
import { ReviewPage } from './incident/pages/ReviewPage';
import { RoomPage } from './incident/pages/RoomPage';
import { StartPage } from './incident/pages/StartPage';
import { CockpitPage } from './pages/CockpitPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/cockpit" element={<CockpitPage />} />
        <Route path="/start" element={<StartPage />} />
        <Route path="/i/:joinToken" element={<RoomPage />} />
        <Route path="/review/:incidentId" element={<ReviewPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
