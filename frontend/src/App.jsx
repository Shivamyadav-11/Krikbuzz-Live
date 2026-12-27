import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import HomePage from './pages/HomePage';
import FixturesPage from './pages/FixturesPage';
import CricketHubPage from './pages/CricketHubPage';
import TeamsPage from './pages/TeamsPage';
import TeamDetailPage from './pages/TeamDetailPage';
import PlayerProfilePage from './pages/PlayerProfilePage';
import LiveMatchPage from './pages/LiveMatchPage';
import LiveIplRedirectPage from './pages/LiveIplRedirectPage';
import ScorecardPage from './pages/ScorecardPage';
import PredictionsPage from './pages/PredictionsPage';
import LeaderboardPage from './pages/LeaderboardPage';
import FanChatPage from './pages/FanChatPage';
import AskMatchPage from './pages/AskMatchPage';
import LoginPage from './pages/LoginPage';
import SignupPage from './pages/SignupPage';
import AdminDashboardPage from './pages/AdminDashboardPage';

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/cricket" element={<Navigate to="/cricket/ipl" replace />} />
        <Route path="/cricket/:category" element={<CricketHubPage />} />
        <Route path="/world-cup" element={<Navigate to="/cricket/t20" replace />} />
        <Route path="/ipl-simulation" element={<Navigate to="/cricket/ipl" replace />} />
        <Route path="/fixtures" element={<FixturesPage />} />
        <Route path="/teams" element={<TeamsPage />} />
        <Route path="/teams/:teamId" element={<TeamDetailPage />} />
        <Route path="/players/:playerId" element={<PlayerProfilePage />} />
        <Route path="/live" element={<LiveIplRedirectPage />} />
        <Route path="/match/:id" element={<LiveMatchPage />} />
        <Route path="/match/:id/scorecard" element={<ScorecardPage />} />
        <Route path="/match/:id/predictions" element={<PredictionsPage />} />
        <Route path="/match/:id/leaderboard" element={<LeaderboardPage />} />
        <Route path="/match/:id/chat" element={<FanChatPage />} />
        <Route path="/match/:id/ask" element={<AskMatchPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route
          path="/admin"
          element={
            <ProtectedRoute requireAdmin>
              <AdminDashboardPage />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
