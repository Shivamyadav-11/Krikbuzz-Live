class BaseFixtureProvider {
  constructor({ id, name, type, baseUrl = null, termsUrl = null, rateLimitPerDay = null }) {
    this.id = id;
    this.name = name;
    this.type = type;
    this.baseUrl = baseUrl;
    this.termsUrl = termsUrl;
    this.rateLimitPerDay = rateLimitPerDay;
  }

  isConfigured() {
    return true;
  }

  async fetchCompetitions() {
    return [];
  }

  async fetchTeams() {
    return [];
  }

  async fetchFixtures(_options = {}) {
    return [];
  }

  async fetchLiveMatches() {
    return [];
  }

  getCoverageInfo() {
    return {
      sourceId: this.id,
      name: this.name,
      type: this.type,
      configured: this.isConfigured(),
      baseUrl: this.baseUrl,
      termsUrl: this.termsUrl,
      rateLimitPerDay: this.rateLimitPerDay,
    };
  }
}

module.exports = BaseFixtureProvider;
