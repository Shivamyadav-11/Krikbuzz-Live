import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { matchAPI, WS_BASE } from '../api/client';
import { requestWicketNotification } from '../utils/format';

function buildWsUrl(base, params = {}) {
  const origin = base || window.location.origin;
  const wsOrigin = origin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:').replace(/\/$/, '');
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const queryStr = qs.toString();
  return `${wsOrigin}/ws${queryStr ? `?${queryStr}` : ''}`;
}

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
  const [activeMatchId, setActiveMatchId] = useState(null);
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
  const [isOffline, setIsOffline] = useState(
    () => (typeof navigator !== 'undefined' ? !navigator.onLine : false)
  );
  const [offlineUpdatedAt, setOfflineUpdatedAt] = useState(null);
  const [lastScorePulse, setLastScorePulse] = useState(0);
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(
    () => typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
  );

  const socketRef = useRef(null);
  const seenSeqRef = useRef(new Set());
  const lastSeqRef = useRef(0);
  const currentCycleRef = useRef(1);
  const seenChatIdsRef = useRef(new Set());
  const matchRef = useRef(null);
  const scorecardTimerRef = useRef(null);

  useEffect(() => {
    matchRef.current = match;
  }, [match]);

  const refreshMatches = useCallback(async () => {
    try {
      const data = await matchAPI.list();
      const list = Array.isArray(data?.matches) ? data.matches : Array.isArray(data) ? data : [];
      setMatches(list);
      // Prefer any live IPL match over generic dummy demo matches
      setActiveMatchId((prev) => {
        if (prev && prev !== 'demo' && prev !== 'ind-aus-t20') return prev;
        const liveIpl = list.find(
          (m) =>
            m.status === 'LIVE' &&
            m.matchId !== 'demo' &&
            m.matchId !== 'ind-aus-t20' &&
            m.matchId !== 'ipl-2027-sim-state'
        );
        return liveIpl ? liveIpl.matchId : prev;
      });
    } catch {
      // Keep existing list on transient errors
    }
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshScorecard = useCallback(async (matchId) => {
    try {
      const data = await matchAPI.scorecard(matchId);
      setScorecard(data);
      setIsOffline(false);
      setOfflineUpdatedAt(null);
      const nowIso = new Date().toISOString();
      if (data?.match) {
        setMatch((prev) => {
          if (
            prev &&
            prev.matchId === data.match.matchId &&
            prev.status === data.match.status &&
            prev.score === data.match.score &&
            prev.wickets === data.match.wickets &&
            prev.currentInnings === data.match.currentInnings &&
            prev.currentOver === data.match.currentOver &&
            prev.currentBall === data.match.currentBall &&
            prev.metadata?.oversDisplay === data.match.metadata?.oversDisplay
          ) {
            return prev;
          }
          return data.match;
        });
      }
      if (Array.isArray(data?.inningsSummaries)) {
        setInningsSummaries(data.inningsSummaries);
      }
      writeOfflineCache(matchId, {
        match: data?.match || matchRef.current,
        scorecard: data,
        inningsSummaries: Array.isArray(data?.inningsSummaries) ? data.inningsSummaries : [],
        updatedAt: nowIso,
      });
      setLastUpdatedAt(nowIso);
    } catch {
      // If offline, restore cached scorecard without wiping existing view
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOffline(true);
        const cached = readOfflineCache(matchId);
        if (cached?.updatedAt) setOfflineUpdatedAt(cached.updatedAt);
      }
    }
  }, []);

  const scheduleScorecardRefresh = useCallback(
    (matchId) => {
      if (scorecardTimerRef.current) return;
      // Throttle scorecard refresh to avoid hammering HTTP on rapid ball events
      scorecardTimerRef.current = setTimeout(() => {
        scorecardTimerRef.current = null;
        refreshScorecard(matchId);
      }, 1500);
    },
    [refreshScorecard]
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

      const incomingCycle = Number(incoming.cycle || 1);
      const cycleChanged = incomingCycle > currentCycleRef.current;
      if (cycleChanged) {
        currentCycleRef.current = incomingCycle;
        setBalls([incoming]);
        setScorecard(null);
        setInningsSummaries([]);
        setWinProbHistory([]);
      } else {
        setBalls((prev) => {
          const next = [...prev, incoming];
          next.sort((a, b) => a.seq - b.seq);
          return next.length > 500 ? next.slice(next.length - 500) : next;
        });
      }

      setLastUpdatedAt(new Date().toISOString());

      if (!isReplay) {
        if (incoming.wickets > 0 || incoming.isWicket) {
          requestWicketNotification(incoming, matchRef.current?.teams);
        }
      }

      if (incoming.totalRuns !== undefined || incoming.overs !== undefined) {
        setMatch((prev) => {
          if (!prev || prev.matchId !== matchId) return prev;
          const updated = {
            ...prev,
            cycle: incomingCycle,
            score: incoming.totalRuns ?? (cycleChanged ? 0 : prev.score),
            wickets: incoming.totalWickets ?? (cycleChanged ? 0 : prev.wickets),
            target: cycleChanged ? null : prev.target,
            currentInnings: incoming.innings ?? prev.currentInnings,
            currentOver: incoming.over ?? prev.currentOver,
            currentBall: incoming.ball ?? prev.currentBall,
            lockedOver: {
              cycle: incomingCycle,
              innings: incoming.innings ?? prev.lockedOver?.innings ?? prev.currentInnings ?? 1,
              over: Math.max(
                cycleChanged || (incoming.innings && incoming.innings !== prev.lockedOver?.innings)
                  ? 0
                  : Number(prev.lockedOver?.over || 0),
                Number(incoming.over || 0)
              ),
            },
            metadata: {
              ...(prev.metadata || {}),
              cycle: incomingCycle,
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
      if (!matchId) {
        setLoading(false);
        setMatch(null);
        return;
      }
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
        const matchCycle = Number(loadedMatch?.cycle || loadedMatch?.metadata?.cycle || 1);
        currentCycleRef.current = matchCycle;
        if (loadedMatch) {
          writeOfflineCache(matchId, { match: loadedMatch, updatedAt: Date.now() });
        }

        const loadedBalls = Array.isArray(ballsRes?.balls) ? ballsRes.balls : [];
        loadedBalls.sort((a, b) => a.seq - b.seq);
        for (const b of loadedBalls) {
          seenSeqRef.current.add(b.seq);
          if (b.seq > lastSeqRef.current) lastSeqRef.current = b.seq;
        }
        // Display only current-cycle balls on scoreboard while tracking global lastSeqRef for replay
        const currentCycleBalls = loadedBalls.filter((b) => Number(b.cycle || 1) === matchCycle);
        setBalls(currentCycleBalls);

        const nowIso = new Date().toISOString();
        setIsOffline(false);
        setOfflineUpdatedAt(null);

        if (scRes) {
          setScorecard(scRes);
          setInningsSummaries(scRes.inningsSummaries || []);
        }
        if (loadedMatch || scRes) {
          writeOfflineCache(matchId, {
            match: loadedMatch,
            scorecard: scRes || null,
            inningsSummaries: scRes?.inningsSummaries || [],
            updatedAt: nowIso,
          });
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
        setLastUpdatedAt(nowIso);
      } catch (err) {
        const offline = readOfflineCache(matchId);
        if (offline?.match || offline?.scorecard) {
          setIsOffline(true);
          if (offline.match) setMatch(offline.match);
          if (offline.scorecard) setScorecard(offline.scorecard);
          if (Array.isArray(offline.inningsSummaries)) {
            setInningsSummaries(offline.inningsSummaries);
          }
          const ts = offline.updatedAt ? new Date(offline.updatedAt).toISOString() : null;
          setOfflineUpdatedAt(ts);
          if (ts) setLastUpdatedAt(ts);
          setError('');
        } else {
          setIsOffline(typeof navigator !== 'undefined' && !navigator.onLine);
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
    if (activeMatchId) {
      loadMatchData(activeMatchId);
    } else {
      setLoading(false);
    }
  }, [activeMatchId, refreshMatches, loadMatchData]);

  useEffect(() => {
    if (!activeMatchId) {
      setConnectionState('idle');
      return undefined;
    }
    let closedByCleanup = false;
    let reconnectTimer = null;
    let attempt = 0;

    const connect = () => {
      if (closedByCleanup) return;
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      const wsUrl = buildWsUrl(WS_BASE, {
        matchId: activeMatchId,
        since: lastSeqRef.current || 0,
      });
      const ws = new WebSocket(wsUrl);
      socketRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setConnectionState('connected');
      };

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;

        switch (msg.type) {
          case 'ball':
            if (msg.matchId && msg.matchId !== activeMatchId) return;
            appendBall(msg, activeMatchId, Boolean(msg.replayed));
            break;
          case 'ball_update':
            if (msg.matchId && msg.matchId !== activeMatchId) return;
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.seq
                  ? { ...b, commentary: msg.commentary ?? b.commentary, aiEnhanced: Boolean(msg.aiEnhanced) }
                  : b
              )
            );
            setMatch((prev) =>
              prev && prev.matchId === activeMatchId && prev.metadata?.lastSeq === msg.seq
                ? {
                    ...prev,
                    metadata: {
                      ...(prev.metadata || {}),
                      lastCommentary: msg.commentary ?? prev.metadata?.lastCommentary,
                    },
                  }
                : prev
            );
            break;
          case 'match_status':
            if (msg.matchId && msg.matchId !== activeMatchId) return;
            setMatch((prev) =>
              prev
                ? {
                    ...prev,
                    status: msg.status || prev.status,
                    simulatorActive:
                      typeof msg.simulatorActive === 'boolean'
                        ? msg.simulatorActive
                        : prev.simulatorActive,
                  }
                : prev
            );
            refreshMatches();
            break;
          case 'chat_message':
            if (msg.matchId && msg.matchId !== activeMatchId) return;
            appendChat(msg);
            break;
          case 'leaderboard_update':
            if (msg.matchId && msg.matchId !== activeMatchId) return;
            if (Array.isArray(msg.leaderboard)) {
              setLeaderboard(msg.leaderboard);
            } else {
              refreshLeaderboard(activeMatchId);
            }
            break;
          case 'innings_summary':
            if (msg.matchId && msg.matchId !== activeMatchId) return;
            if (msg.cycle && Number(msg.cycle) !== currentCycleRef.current) return;
            setInningsSummaries((prev) => {
              const targetCycle = Number(msg.cycle || currentCycleRef.current);
              const filtered = prev.filter(
                (s) =>
                  !(
                    Number(s.innings) === Number(msg.innings) &&
                    Number(s.cycle || currentCycleRef.current) === targetCycle
                  )
              );
              return [...filtered, msg].sort((a, b) => a.innings - b.innings);
            });
            break;
          case 'match_reset':
            if (msg.matchId && msg.matchId !== activeMatchId) return;
            loadMatchData(activeMatchId);
            break;
          case 'win_probability': {
            if (msg.matchId && msg.matchId !== activeMatchId) return;
            setWinProbability(msg);
            setWinProbHistory((prev) => {
              const key = msg.stateKey || `${msg.innings}-${msg.over}-${msg.ball}-${msg.seq}`;
              const existingIdx = prev.findIndex(
                (item) =>
                  (item.stateKey || `${item.innings}-${item.over}-${item.ball}-${item.seq}`) === key
              );
              if (existingIdx >= 0) {
                const copy = [...prev];
                copy[existingIdx] = msg;
                return copy;
              }
              const next = [...prev, msg].sort((a, b) => (a.seq || 0) - (b.seq || 0));
              return next.length > 150 ? next.slice(next.length - 150) : next;
            });
            break;
          }
          default:
            break;
        }
      };

      ws.onerror = () => {
        setConnectionState('disconnected');
      };

      ws.onclose = () => {
        if (closedByCleanup) return;
        setConnectionState('reconnecting');
        // Exponential backoff with jitter (capped at 10s)
        const base = Math.min(1000 * Math.pow(2, attempt), 10000);
        const jitter = Math.floor(Math.random() * 500);
        attempt += 1;
        reconnectTimer = setTimeout(connect, base + jitter);
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (socketRef.current) {
        try {
          socketRef.current.close();
        } catch {
          // Ignore
        }
        socketRef.current = null;
      }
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

  const boundRefreshScorecard = useCallback(
    () => (activeMatchId ? refreshScorecard(activeMatchId) : undefined),
    [activeMatchId, refreshScorecard]
  );
  const boundRefreshLeaderboard = useCallback(
    () => (activeMatchId ? refreshLeaderboard(activeMatchId) : undefined),
    [activeMatchId, refreshLeaderboard]
  );
  const boundReloadMatch = useCallback(
    () => (activeMatchId ? loadMatchData(activeMatchId) : undefined),
    [activeMatchId, loadMatchData]
  );

  const contextValue = useMemo(
    () => ({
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
      isOffline,
      offlineUpdatedAt,
      lastScorePulse,
      wicketAlertsEnabled,
      enableWicketAlerts,
      refreshMatches,
      refreshScorecard: boundRefreshScorecard,
      refreshLeaderboard: boundRefreshLeaderboard,
      appendChat,
      reloadMatch: boundReloadMatch,
    }),
    [
      matches,
      activeMatchId,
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
      isOffline,
      offlineUpdatedAt,
      lastScorePulse,
      wicketAlertsEnabled,
      enableWicketAlerts,
      refreshMatches,
      boundRefreshScorecard,
      boundRefreshLeaderboard,
      appendChat,
      boundReloadMatch,
    ]
  );

  return <MatchContext.Provider value={contextValue}>{children}</MatchContext.Provider>;
}

export function useMatch() {
  const ctx = useContext(MatchContext);
  if (!ctx) throw new Error('useMatch must be used inside MatchProvider');
  return ctx;
}
