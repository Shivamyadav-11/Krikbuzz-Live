import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import LoadingSpinner from './LoadingSpinner';

export default function ProtectedRoute({ children, requireAdmin = false }) {
  const { isAuthenticated, isAdmin, loading } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingSpinner label="Verifying session..." />;
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  if (requireAdmin && !isAdmin) {
    return (
      <div className="card mx-auto my-12 max-w-lg p-8 text-center">
        <h2 className="text-xl font-bold text-white">Admin Access Required</h2>
        <p className="mt-2 text-sm text-slate-400">
          This area is restricted to ADMIN accounts. Sign in with an administrator account to manage
          matches, simulations, and moderation.
        </p>
      </div>
    );
  }
  return children;
}
