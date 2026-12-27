import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || '';
export const WS_BASE = import.meta.env.VITE_WS_URL || API_BASE || window.location.origin;

const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 15000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('krikbuzz_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error?.config;
    const isTransientGet =
      config &&
      String(config.method || 'get').toLowerCase() === 'get' &&
      !error.response &&
      !config._retriedOnce;

    if (isTransientGet) {
      config._retriedOnce = true;
      await new Promise((resolve) => setTimeout(resolve, 600));
      return api.request(config);
    }

    const endpoint = config?.url ? `${String(config.method || 'GET').toUpperCase()} ${config.url}` : '';
    const isNetworkErr = !error?.response && /network error/i.test(String(error?.message || ''));
    const message =
      error?.response?.data?.error ||
      error?.response?.data?.message ||
      (isNetworkErr
        ? `Cannot reach backend API${endpoint ? ` (${endpoint})` : ''}. Confirm the backend server is running.`
        : error?.message) ||
      'Request failed';
    error.friendlyMessage = message;
    return Promise.reject(error);
  }
);

export const authAPI = {
  signup: (payload) => api.post('/api/auth/signup', payload).then((r) => r.data),
  login: (payload) => api.post('/api/auth/login', payload).then((r) => r.data),
  me: () => api.get('/api/auth/me').then((r) => r.data),
};

export const matchAPI = {
  health: () => api.get('/api/health').then((r) => r.data),
  list: () => api.get('/api/matches').then((r) => r.data),
  get: (id) => api.get(`/api/matches/${id}`).then((r) => r.data),
  balls: (id, since = 0) =>
    api.get(`/api/matches/${id}/balls`, { params: { since } }).then((r) => r.data),
  scorecard: (id) => api.get(`/api/matches/${id}/scorecard`).then((r) => r.data),
  summary: (id) => api.get(`/api/matches/${id}/summary`).then((r) => r.data),
  winProbability: (id) => api.get(`/api/matches/${id}/win-probability`).then((r) => r.data),
  predictions: (id) => api.get(`/api/matches/${id}/predictions`).then((r) => r.data),
  submitPrediction: (id, payload) =>
    api.post(`/api/matches/${id}/predictions`, payload).then((r) => r.data),
  leaderboard: (id) => api.get(`/api/matches/${id}/leaderboard`).then((r) => r.data),
  overallLeaderboard: () => api.get('/api/leaderboard').then((r) => r.data),
  chatHistory: (id) => api.get(`/api/matches/${id}/chat`).then((r) => r.data),
  sendChat: (id, text) => api.post(`/api/matches/${id}/chat`, { text }).then((r) => r.data),
  ask: (id, question) => api.post(`/api/matches/${id}/ask`, { question }).then((r) => r.data),
  simulate: (id, payload = {}) =>
    api.post(`/api/matches/${id}/simulate`, payload).then((r) => r.data),
};

export const fixtureAPI = {
  list: (params = {}) => api.get('/api/fixtures', { params }).then((r) => r.data),
  summary: () => api.get('/api/fixtures/summary').then((r) => r.data),
  competitions: (params = {}) =>
    api.get('/api/fixtures/competitions', { params }).then((r) => r.data),
  teams: (params = {}) => api.get('/api/fixtures/teams', { params }).then((r) => r.data),
  get: (id) => api.get(`/api/fixtures/${id}`).then((r) => r.data),
};

export const cricketAPI = {
  summary: () => api.get('/api/cricket/summary').then((r) => r.data),
  category: (category, params = {}) => api.get(`/api/cricket/${category}`, { params }).then((r) => r.data),
  iplPointsTable: (season = '2027') =>
    api.get('/api/cricket/ipl/points-table', { params: { season } }).then((r) => r.data),
};

export const iplSimAPI = {
  overview: () => api.get('/api/ipl-sim/overview').then((r) => r.data),
  fixtures: (params = {}) => api.get('/api/ipl-sim/fixtures', { params }).then((r) => r.data),
  pointsTable: () => api.get('/api/ipl-sim/points-table').then((r) => r.data),
  playoffs: () => api.get('/api/ipl-sim/playoffs').then((r) => r.data),
  logs: () => api.get('/api/ipl-sim/logs').then((r) => r.data),
  match: (matchId) => api.get(`/api/ipl-sim/matches/${encodeURIComponent(matchId)}`).then((r) => r.data),
  start: (payload = {}) =>
    api.post('/api/ipl-sim/start', typeof payload === 'number' ? { ballIntervalMs: payload } : payload).then((r) => r.data),
  pause: () => api.post('/api/ipl-sim/pause').then((r) => r.data),
  resume: () => api.post('/api/ipl-sim/resume').then((r) => r.data),
  nextMatch: (allowFutureOverride = false) =>
    api.post('/api/ipl-sim/next-match', { allowFutureOverride }).then((r) => r.data),
  setAutoProgress: (enabled) => api.put('/api/ipl-sim/auto-progress', { enabled }).then((r) => r.data),
  setInterval: (ballIntervalMs) => api.put('/api/ipl-sim/interval', { ballIntervalMs }).then((r) => r.data),
  reset: () => api.post('/api/ipl-sim/reset', { confirm: true }).then((r) => r.data),
  devRunnerState: () => api.get('/api/ipl-sim/dev-runner/state').then((r) => r.data),
  devRunnerStart: (payload = {}) => api.post('/api/ipl-sim/dev-runner/start', payload).then((r) => r.data),
  devRunnerPause: () => api.post('/api/ipl-sim/dev-runner/pause').then((r) => r.data),
  devRunnerResume: () => api.post('/api/ipl-sim/dev-runner/resume').then((r) => r.data),
  devRunnerNextMatch: (payload = {}) => api.post('/api/ipl-sim/dev-runner/next-match', payload).then((r) => r.data),
  devRunnerStop: () => api.post('/api/ipl-sim/dev-runner/stop').then((r) => r.data),
};

export const cwcAPI = {
  overview: () => api.get('/api/cwc-2027/overview').then((r) => r.data),
  fixtures: (params = {}) => api.get('/api/cwc-2027/fixtures', { params }).then((r) => r.data),
  standings: () => api.get('/api/cwc-2027/standings').then((r) => r.data),
};

export const testSimAPI = {
  overview: () => api.get('/api/test-sim/overview').then((r) => r.data),
  fixtures: (params = {}) => api.get('/api/test-sim/fixtures', { params }).then((r) => r.data),
  series: () => api.get('/api/test-sim/series').then((r) => r.data),
  match: (matchId) => api.get(`/api/test-sim/matches/${encodeURIComponent(matchId)}`).then((r) => r.data),
};

export const teamsAPI = {
  ipl2027Meta: () => api.get('/api/teams/ipl-2027/meta').then((r) => r.data),
  list: (params = {}) => api.get('/api/teams', { params }).then((r) => r.data),
  get: (teamId, params = {}) => api.get(`/api/teams/${teamId}`, { params }).then((r) => r.data),
};

export const playersAPI = {
  list: (params = {}) => api.get('/api/players', { params }).then((r) => r.data),
  get: (playerId) => api.get(`/api/players/${encodeURIComponent(playerId)}`).then((r) => r.data),
};

export const pushAPI = {
  publicKey: () => api.get('/api/push/public-key').then((r) => r.data),
  status: () => api.get('/api/push/status').then((r) => r.data),
  subscribe: (subscription, matchId = 'demo') =>
    api.post('/api/push/subscribe', { subscription, matchId }).then((r) => r.data),
  unsubscribe: (endpoint) =>
    api.delete('/api/push/unsubscribe', { data: { endpoint } }).then((r) => r.data),
};

export const adminAPI = {
  overview: () => api.get('/api/admin/overview').then((r) => r.data),
  users: () => api.get('/api/admin/users').then((r) => r.data),
  moderation: () => api.get('/api/admin/moderation').then((r) => r.data),
  simulate: (id, action) =>
    api.post(`/api/matches/${id}/simulate`, { action }).then((r) => r.data),
  fixtures: (params = {}) => api.get('/api/admin/fixtures', { params }).then((r) => r.data),
  fixtureSyncStatus: () => api.get('/api/admin/fixtures/sync-status').then((r) => r.data),
  syncFixtures: (payload = { mode: 'upcoming' }) =>
    api.post('/api/admin/fixtures/sync', payload).then((r) => r.data),
  updateFixture: (id, payload) =>
    api.patch(`/api/admin/fixtures/${id}`, payload).then((r) => r.data),
  teamSyncStatus: () => api.get('/api/admin/teams/sync-status').then((r) => r.data),
  syncTeams: () => api.post('/api/admin/teams/sync').then((r) => r.data),
  syncIpl2027: () => api.post('/api/admin/ipl-2027/sync').then((r) => r.data),
  syncIplTeams: () => api.post('/api/admin/sync/ipl-teams').then((r) => r.data),
  syncIplSquads: () => api.post('/api/admin/sync/ipl-squads').then((r) => r.data),
  syncInternationalTeams: () => api.post('/api/admin/sync/international-teams').then((r) => r.data),
  syncT20iSquads: (payload = {}) => api.post('/api/admin/sync/t20i-squads', payload).then((r) => r.data),
  syncTestSquads: (payload = {}) => api.post('/api/admin/sync/test-squads', payload).then((r) => r.data),
  syncSquads: (payload) => api.post('/api/admin/squads/sync', payload).then((r) => r.data),
  syncPlayers: (payload) => api.post('/api/admin/players/sync', payload).then((r) => r.data),
  demoTeams: () => api.get('/api/admin/demo/teams').then((r) => r.data),
  setDemoTeams: (payload) => api.put('/api/admin/demo/teams', payload).then((r) => r.data),
};

export default api;
