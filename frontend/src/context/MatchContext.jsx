import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { matchAPI, WS_BASE } from '../api/client';
import { requestWicketNotification } from '../utils/format';

const MatchContext = createContext(null);

function cacheKey(matchId) {
  return `krikbuzz_offline_${matchId}`;
}

function readOfflineCache(matchId) {
  try {
    const raw = localStorage.getItem(cacheKey(matchId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeOfflineCache(matchId, payload) {
  try {
    localStorage.setItem(cacheKey(matchId), JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function MatchProvider({ children }) {
  const [matches, setMatches] = useState([]);
  const [activeMatchId, setActiveMatchId] = useState('demo');
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [scorecard, setScorecard] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [inningsSummaries, setInningsSummaries] = useState([]);
  const [winProbability, setWinProbability] = useState(null);
  const [winProbHistory, setWinProbHistory] = useState([]);
  const [connectionState, setConnectionState] = useState('connecting');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [lastScorePulse, setLastScorePulse] = useState(0);
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(
    () => typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
  );

  const socketRef = useRef(null);
  const seenSeqRef = useRef(new Set());
  const lastSeqRef = useRef(0);
  const seenChatIdsRef = useRef(new Set());
  const matchRef = useRef(null);
  const scorecardTimerRef = useRef(null);

  useEffect(() => {
    matchRef.current = match;
  }, [match]);

  const refreshMatches = useCallback(async () => {
    try {
      const data = await matchAPI.list();
      setMatches(Array.isArray(data?.matches) ? data.matches : Array.isArray(data) ? data : []);
    } catch {
      // Keep existing list on transient errors
    }
  }, []);

  const refreshScorecard = useCallback(async (matchId) => {
    try {
      const data = await matchAPI.scorecard(matchId);
      setScorecard(data);
      if (data?.match) {
        setMatch(data.match);
      }
      if (Array.isArray(data?.inningsSummaries)) {
        setInningsSummaries(data.inningsSummaries);
      }
    } catch {
      // Ignore transient error
    }
  }, []);

  const scheduleScorecardRefresh = useCallback(
    (matchId) => {
      if (scorecardTimerRef.current) return;
      scorecardTimerRef.current = setTimeout(() => {
        scorecardTimerRef.current = null;
        refreshScorecard(matchId);
        refreshMatches();
      }, 600);
    },
    [refreshScorecard, refreshMatches]
  );

  const refreshLeaderboard = useCallback(async (matchId) => {
    try {
      const data = await matchAPI.leaderboard(matchId);
      setLeaderboard(
        Array.isArray(data?.leaderboard) ? data.leaderboard : Array.isArray(data) ? data : []
      );
    } catch {
      // Ignore
    }
  }, []);

  const appendBall = useCallback(
    (incoming, matchId, isReplay = false) => {
      if (!incoming || typeof incoming.seq !== 'number') return;
      if (seenSeqRef.current.has(incoming.seq)) return;
      seenSeqRef.current.add(incoming.seq);
      if (incoming.seq > lastSeqRef.current) {
        lastSeqRef.current = incoming.seq;
      }

      setBalls((prev) => {
        const next = [...prev, incoming];
        next.sort((a, b) => a.seq - b.seq);
        return next.length > 500 ? next.slice(next.length - 500) : next;
      });

      setLastUpdatedAt(new Date().toISOString());

      if (!isReplay) {
        setLastScorePulse(Date.now());
        if (incoming.wickets > 0 || incoming.isWicket) {
          requestWicketNotification(incoming, matchRef.current?.teams);
        }
      }

      if (incoming.totalRuns !== undefined || incoming.overs !== undefined) {
        setMatch((prev) => {
          if (!prev || prev.matchId !== matchId) return prev;
          const updated = {
            ...prev,
            score: incoming.totalRuns ?? prev.score,
            wickets: incoming.totalWickets ?? prev.wickets,
            currentInnings: incoming.innings ?? prev.currentInnings,
            currentOver: incoming.over ?? prev.currentOver,
            currentBall: incoming.ball ?? prev.currentBall,
            metadata: {
              ...(prev.metadata || {}),
              oversDisplay: incoming.oversDisplay || incoming.overs || prev.metadata?.oversDisplay,
              runRate: incoming.runRate ?? prev.metadata?.runRate,
              lastCommentary: incoming.commentary || prev.metadata?.lastCommentary,
              lastSeq: Math.max(prev.metadata?.lastSeq || 0, incoming.seq),
            },
          };
          writeOfflineCache(matchId, { match: updated, updatedAt: Date.now() });
          return updated;
        });
      }

      scheduleScorecardRefresh(matchId);
    },
    [scheduleScorecardRefresh]
  );

  const appendChat = useCallback((msg) => {
    if (!msg) return;
    const id = msg._id || msg.id || `${msg.userId}-${msg.timestamp}-${msg.text}`;
    if (seenChatIdsRef.current.has(id)) return;
    seenChatIdsRef.current.add(id);
    setChatMessages((prev) => {
      const next = [...prev, msg];
      return next.length > 200 ? next.slice(next.length - 200) : next;
    });
  }, []);

  const loadMatchData = useCallback(
    async (matchId) => {
      setLoading(true);
      setError('');
      seenSeqRef.current = new Set();
      lastSeqRef.current = 0;
      seenChatIdsRef.current = new Set();

      try {
        const [matchRes, ballsRes, scRes, chatRes, lbRes, wpRes] = await Promise.all([
          matchAPI.get(matchId),
          matchAPI.balls(matchId, 0),
          matchAPI.scorecard(matchId).catch(() => null),
          matchAPI.chatHistory(matchId).catch(() => ({ messages: [] })),
          matchAPI.leaderboard(matchId).catch(() => ({ leaderboard: [] })),
          matchAPI.winProbability(matchId).catch(() => null),
        ]);

        const loadedMatch = matchRes?.match || matchRes;
        setMatch(loadedMatch);
        if (loadedMatch) {
          writeOfflineCache(matchId, { match: loadedMatch, updatedAt: Date.now() });
        }

        const loadedBalls = Array.isArray(ballsRes?.balls) ? ballsRes.balls : [];
        loadedBalls.sort((a, b) => a.seq - b.seq);
        for (const b of loadedBalls) {
          seenSeqRef.current.add(b.seq);
          if (b.seq > lastSeqRef.current) lastSeqRef.current = b.seq;
        }
        setBalls(loadedBalls);

        if (scRes) {
          setScorecard(scRes);
          setInningsSummaries(scRes.inningsSummaries || []);
        }

        const loadedChat = Array.isArray(chatRes?.messages) ? chatRes.messages : [];
        for (const m of loadedChat) {
          const id = m._id || m.id || `${m.userId}-${m.timestamp}-${m.text}`;
          seenChatIdsRef.current.add(id);
        }
        setChatMessages(loadedChat);

        const loadedLb = Array.isArray(lbRes?.leaderboard)
          ? lbRes.leaderboard
          : Array.isArray(lbRes)
            ? lbRes
            : [];
        setLeaderboard(loadedLb);
        setWinProbability(wpRes?.current || null);
        setWinProbHistory(Array.isArray(wpRes?.history) ? wpRes.history : []);
        setLastUpdatedAt(new Date().toISOString());
      } catch (err) {
        const offline = readOfflineCache(matchId);
        if (offline?.match) {
          setMatch(offline.match);
          setError('Showing cached offline scoreboard. Attempting to reconnect...');
        } else {
          setError(err.friendlyMessage || 'Failed to load match data');
        }
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    refreshMatches();
    loadMatchData(activeMatchId);
  }, [activeMatchId, refreshMatches, loadMatchData]);

  useEffect(() => {
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    setConnectionState('connecting');
    const socket = io(WS_BASE, {
      path: '/ws',
      transports: ['websocket', 'polling'],
      query: {
        matchId: activeMatchId,
        since: String(lastSeqRef.current || 0),
      },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setConnectionState('connected');
      socket.emit('sync', { matchId: activeMatchId, since: lastSeqRef.current || 0 });
    });

    socket.io.on('reconnect_attempt', () => {
      socket.io.opts.query = {
        matchId: activeMatchId,
        since: String(lastSeqRef.current || 0),
      };
      setConnectionState('reconnecting');
    });

    socket.on('disconnect', () => {
      setConnectionState('disconnected');
    });

    socket.on('connect_error', () => {
      setConnectionState('disconnected');
    });

    socket.on('ball', (ballEvent) => {
      if (ballEvent?.matchId && ballEvent.matchId !== activeMatchId) return;
      appendBall(ballEvent, activeMatchId, Boolean(ballEvent?.replayed));
    });

    socket.on('match_status', (statusPayload) => {
      if (statusPayload?.matchId && statusPayload.matchId !== activeMatchId) return;
      setMatch((prev) =>
        prev
          ? {
              ...prev,
              status: statusPayload.status || prev.status,
              simulatorActive:
                typeof statusPayload.simulatorActive === 'boolean'
                  ? statusPayload.simulatorActive
                  : prev.simulatorActive,
            }
          : prev
      );
      refreshMatches();
    });

    socket.on('chat_message', (msg) => {
      if (msg?.matchId && msg.matchId !== activeMatchId) return;
      appendChat(msg);
    });

    socket.on('leaderboard_update', (payload) => {
      if (payload?.matchId && payload.matchId !== activeMatchId) return;
      if (Array.isArray(payload?.leaderboard)) {
        setLeaderboard(payload.leaderboard);
      } else {
        refreshLeaderboard(activeMatchId);
      }
    });

    socket.on('innings_summary', (summary) => {
      if (!summary) return;
      setInningsSummaries((prev) => {
        const filtered = prev.filter((s) => s.innings !== summary.innings);
        return [...filtered, summary].sort((a, b) => a.innings - b.innings);
      });
    });

    socket.on('match_reset', (payload) => {
      if (payload?.matchId && payload.matchId !== activeMatchId) return;
      loadMatchData(activeMatchId);
    });

    socket.on('win_probability', (wp) => {
      if (!wp || (wp.matchId && wp.matchId !== activeMatchId)) return;
      setWinProbability(wp);
      setWinProbHistory((prev) => {
        const key = wp.stateKey || `${wp.innings}-${wp.over}-${wp.ball}-${wp.seq}`;
        const existingIdx = prev.findIndex(
          (item) => (item.stateKey || `${item.innings}-${item.over}-${item.ball}-${item.seq}`) === key
        );
        if (existingIdx >= 0) {
          const copy = [...prev];
          copy[existingIdx] = wp;
          return copy;
        }
        const next = [...prev, wp].sort((a, b) => (a.seq || 0) - (b.seq || 0));
        return next.length > 150 ? next.slice(next.length - 150) : next;
      });
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      if (scorecardTimerRef.current) {
        clearTimeout(scorecardTimerRef.current);
        scorecardTimerRef.current = null;
      }
    };
  }, [activeMatchId, appendBall, appendChat, refreshLeaderboard, refreshMatches, loadMatchData]);

  const enableWicketAlerts = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return false;
    if (Notification.permission === 'granted') {
      setWicketAlertsEnabled(true);
      return true;
    }
    const perm = await Notification.requestPermission();
    const granted = perm === 'granted';
    setWicketAlertsEnabled(granted);
    return granted;
  }, []);

  return (
    <MatchContext.Provider
      value={{
        matches,
        activeMatchId,
        setActiveMatchId,
        match,
        balls,
        scorecard,
        chatMessages,
        leaderboard,
        inningsSummaries,
        winProbability,
        winProbHistory,
        connectionState,
        loading,
        error,
        lastUpdatedAt,
        lastScorePulse,
        wicketAlertsEnabled,
        enableWicketAlerts,
        refreshMatches,
        refreshScorecard: () => refreshScorecard(activeMatchId),
        refreshLeaderboard: () => refreshLeaderboard(activeMatchId),
        appendChat,
        reloadMatch: () => loadMatchData(activeMatchId),
      }}
    >
      {children}
    </MatchContext.Provider>
  );
}

export function useMatch() {
  const ctx = useContext(MatchContext);
  if (!ctx) throw new Error('useMatch must be used inside MatchProvider');
  return ctx;
}
