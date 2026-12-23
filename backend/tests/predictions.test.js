const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getBucketForRuns,
  calculatePredictionPoints,
} = require('../src/services/predictionService');

test('getBucketForRuns maps run totals into exact buckets', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');
  assert.equal(getBucketForRuns(24), '11+');
});

test('calculatePredictionPoints awards 10 exact, 3 adjacent, 0 non-adjacent', () => {
  assert.equal(calculatePredictionPoints('0-5', 4), 10);
  assert.equal(calculatePredictionPoints('6-10', 8), 10);
  assert.equal(calculatePredictionPoints('11+', 15), 10);

  assert.equal(calculatePredictionPoints('0-5', 7), 3);
  assert.equal(calculatePredictionPoints('6-10', 3), 3);
  assert.equal(calculatePredictionPoints('6-10', 12), 3);
  assert.equal(calculatePredictionPoints('11+', 9), 3);

  assert.equal(calculatePredictionPoints('0-5', 14), 0);
  assert.equal(calculatePredictionPoints('11+', 2), 0);
});
