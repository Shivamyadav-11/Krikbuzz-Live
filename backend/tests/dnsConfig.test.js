const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_LOCAL_DNS_SERVERS,
  parseDnsServers,
  configureDns,
} = require('../src/config/dns');

function createMockDns(initial = ['127.0.0.1']) {
  let servers = [...initial];
  let setCalls = 0;
  return {
    getServers: () => [...servers],
    setServers: (next) => {
      setCalls += 1;
      servers = [...next];
    },
    getSetCalls: () => setCalls,
  };
}

test('parseDnsServers keeps valid IPv4/IPv6 addresses and drops invalid tokens', () => {
  assert.deepEqual(parseDnsServers('8.8.8.8, 1.1.1.1, not-an-ip, 2001:4860:4860::8888'), [
    '8.8.8.8',
    '1.1.1.1',
    '2001:4860:4860::8888',
  ]);
  assert.deepEqual(parseDnsServers(''), []);
});

test('configureDns applies 8.8.8.8,1.1.1.1 fallback in non-production when DNS_SERVERS is unset', () => {
  const mockDns = createMockDns(['127.0.0.1']);
  const result = configureDns({ rawServers: undefined, isProduction: false, force: true, dnsModule: mockDns });
  assert.equal(result.applied, true);
  assert.equal(result.source, 'local-fallback');
  assert.deepEqual(mockDns.getServers(), DEFAULT_LOCAL_DNS_SERVERS);
  assert.equal(mockDns.getSetCalls(), 1);
});

test('configureDns respects explicit DNS_SERVERS env value', () => {
  const mockDns = createMockDns(['127.0.0.1']);
  const result = configureDns({ rawServers: '9.9.9.9, 1.0.0.1', isProduction: true, force: true, dnsModule: mockDns });
  assert.equal(result.applied, true);
  assert.equal(result.source, 'env');
  assert.deepEqual(mockDns.getServers(), ['9.9.9.9', '1.0.0.1']);
});

test('configureDns leaves system DNS untouched in production when unset or disabled', () => {
  const prodDns = createMockDns(['10.0.0.2']);
  const prodRes = configureDns({ rawServers: '', isProduction: true, force: true, dnsModule: prodDns });
  assert.equal(prodRes.applied, false);
  assert.equal(prodRes.source, 'production-system');
  assert.deepEqual(prodDns.getServers(), ['10.0.0.2']);

  const disabledDns = createMockDns(['127.0.0.1']);
  const disabledRes = configureDns({ rawServers: 'system', isProduction: false, force: true, dnsModule: disabledDns });
  assert.equal(disabledRes.applied, false);
  assert.equal(disabledRes.source, 'disabled-by-env');
  assert.deepEqual(disabledDns.getServers(), ['127.0.0.1']);
});

test('configureDns safely handles invalid DNS_SERVERS without crashing', () => {
  const mockDns = createMockDns(['127.0.0.1']);
  const result = configureDns({ rawServers: 'bad-host, invalid', isProduction: false, force: true, dnsModule: mockDns });
  assert.equal(result.applied, false);
  assert.equal(result.source, 'invalid-env');
  assert.deepEqual(mockDns.getServers(), ['127.0.0.1']);
});
