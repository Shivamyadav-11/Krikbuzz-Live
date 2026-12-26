const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyMongoError, redactMongoUri } = require('../src/config/db');

test('redactMongoUri strips full mongodb and mongodb+srv URIs with credentials', () => {
  const out = redactMongoUri(
    'Failed connecting to mongodb+srv://user:supersecret@cluster.mongodb.net/krikbuzz_live?retryWrites=true'
  );
  assert.equal(out.includes('supersecret'), false);
  assert.equal(out.includes('user:'), false);
  assert.match(out, /mongodb:\/\/\[REDACTED\]/);
});

test('classifyMongoError distinguishes TLS/IP rejection, DNS, auth, TCP, and replica set errors', () => {
  const tlsAlertErr = {
    name: 'MongooseServerSelectionError',
    message: 'Could not connect to any servers',
    reason: {
      type: 'ReplicaSetNoPrimary',
      servers: new Map([
        [
          'ac-shard-00-00.example.mongodb.net:27017',
          { error: { message: 'SSL routines:ssl3_read_bytes:tlsv1 alert internal error:SSL alert number 80' } },
        ],
      ]),
    },
  };
  assert.equal(classifyMongoError(tlsAlertErr).category, 'TLS_REJECTED_OR_IP_NOT_ALLOWED');

  assert.equal(
    classifyMongoError({ message: 'querySrv ECONNREFUSED _mongodb._tcp.example.mongodb.net' }).category,
    'DNS_ERROR'
  );

  assert.equal(
    classifyMongoError({ code: 18, message: 'Authentication failed.' }).category,
    'AUTH_ERROR'
  );

  assert.equal(
    classifyMongoError({ message: 'connect ETIMEDOUT 127.0.0.1:27017' }).category,
    'TCP_UNREACHABLE'
  );

  assert.equal(
    classifyMongoError({ name: 'MongooseServerSelectionError', message: 'ReplicaSetNoPrimary' }).category,
    'REPLICA_SET_SELECTION_FAILED'
  );
});
