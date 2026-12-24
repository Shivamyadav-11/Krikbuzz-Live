const dns = require('node:dns');
const net = require('node:net');

const DEFAULT_LOCAL_DNS_SERVERS = ['8.8.8.8', '1.1.1.1'];
const DISABLE_VALUES = new Set(['false', 'off', 'none', 'system']);

let dnsConfigured = false;

function parseDnsServers(raw) {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && net.isIP(s) !== 0);
}

/**
 * Configure Node.js DNS servers before Mongoose/MongoDB SRV resolution.
 * Zero dependency on env.js/db.js/mongoose to avoid circular dependencies.
 *
 * - Explicit DNS_SERVERS=false|off|none|system keeps system DNS.
 * - Explicit DNS_SERVERS="8.8.8.8,1.1.1.1" validates and applies custom IPs.
 * - Unset in development/test falls back to 8.8.8.8,1.1.1.1.
 * - Unset in production keeps platform-provided DNS.
 */
function configureDns({
  rawServers = process.env.DNS_SERVERS,
  isProduction = (process.env.NODE_ENV || 'development') === 'production',
  force = false,
  dnsModule = dns,
} = {}) {
  if (dnsConfigured && !force) {
    return { applied: false, servers: dnsModule.getServers(), source: 'already-configured' };
  }

  const normalizedRaw = typeof rawServers === 'string' ? rawServers.trim() : '';
  if (normalizedRaw && DISABLE_VALUES.has(normalizedRaw.toLowerCase())) {
    dnsConfigured = true;
    return { applied: false, servers: dnsModule.getServers(), source: 'disabled-by-env' };
  }

  let servers = [];
  let source = 'system';

  if (normalizedRaw) {
    servers = parseDnsServers(normalizedRaw);
    if (servers.length === 0) {
      console.warn('[DNS] DNS_SERVERS contained no valid IP addresses; keeping system DNS');
      dnsConfigured = true;
      return { applied: false, servers: dnsModule.getServers(), source: 'invalid-env' };
    }
    source = 'env';
  } else if (!isProduction) {
    servers = [...DEFAULT_LOCAL_DNS_SERVERS];
    source = 'local-fallback';
  } else {
    dnsConfigured = true;
    return { applied: false, servers: dnsModule.getServers(), source: 'production-system' };
  }

  try {
    dnsModule.setServers(servers);
    dnsConfigured = true;
    console.log(`[DNS] Configured Node.js DNS servers (${source}): ${servers.join(', ')}`);
    return { applied: true, servers, source };
  } catch (err) {
    console.warn(`[DNS] Could not apply DNS servers (${err.message}); keeping system DNS`);
    dnsConfigured = true;
    return { applied: false, servers: dnsModule.getServers(), source: 'error-fallback' };
  }
}

module.exports = {
  DEFAULT_LOCAL_DNS_SERVERS,
  parseDnsServers,
  configureDns,
};
