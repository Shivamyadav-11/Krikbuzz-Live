const Official2027Provider = require('./official2027Provider');
const CricketDataProvider = require('./cricketDataProvider');

const providers = [new Official2027Provider(), new CricketDataProvider()];

function getAllProviders() {
  return providers;
}

function getProviderById(id) {
  return providers.find((p) => p.id === id) || null;
}

function getProvidersSummary() {
  return providers.map((p) => p.getCoverageInfo());
}

module.exports = {
  getAllProviders,
  getProviderById,
  getProvidersSummary,
};
