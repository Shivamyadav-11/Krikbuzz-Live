import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Activity, CalendarDays, RefreshCw } from 'lucide-react';
import { iplSimAPI } from '../api/client';
import LoadingSpinner from '../components/LoadingSpinner';
import EmptyState from '../components/EmptyState';

/**
 * Public /live route: opens the currently running IPL match in the existing Match Centre.
 * NEVER redirects to the generic /match/demo dummy match.
 */
export default function LiveIplRedirectPage() {
  const [liveMatchId, setLiveMatchId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const checkLive = async () => {
    setLoading(true);
    setError('');
    try {
      const ov = await iplSimAPI.overview();
      const id = ov?.liveMatch?.matchId || ov?.schedulerHealth?.currentMatchId || null;
      setLiveMatchId(id && id !== 'demo' && id !== 'ind-aus-t20' ? id : null);
    } catch (err) {
      setError(err.friendlyMessage || 'Could not check live IPL matches.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkLive();
  }, []);

  if (loading) return <LoadingSpinner label="Checking live IPL matches..." />;
  if (liveMatchId) return <Navigate to={`/match/${encodeURIComponent(liveMatchId)}`} replace />;

  return (
    <EmptyState
      icon={Activity}
      title="No IPL Match Currently Live"
      description={
        error ||
        'Generic demo matches are excluded from the public Live section. View the IPL 2027 schedule and points table, or start the local simulation scheduler.'
      }
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" onClick={checkLive} className="btn-secondary">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
          <Link to="/cricket/ipl" className="btn-primary">
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            View IPL Schedule &amp; Table
          </Link>
        </div>
      }
    />
  );
}
