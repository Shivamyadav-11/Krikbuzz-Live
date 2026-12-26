const { IPL_2027_FRANCHISES } = require('./ipl2027Catalog');

const flagUrl = (code) => (code ? `https://flagcdn.com/w80/${code.toLowerCase()}.png` : null);

/**
 * Official IPL franchises (all 10 active franchises) with verified IPL 2027 metadata.
 * Actual player squads are populated via explicit `syncIpl2027Catalog()` or CricketData.org API sync.
 */
const IPL_TEAMS = IPL_2027_FRANCHISES.map((t) => ({
  teamId: t.teamId,
  name: t.name,
  shortName: t.shortName,
  country: t.country,
  flagCode: t.flagCode,
  primaryColor: t.primaryColor,
  aliases: t.aliases,
  season: t.season,
  captain: t.captain,
  headCoach: t.headCoach,
  mentor: t.mentor,
  purseRemainingCr: t.purseRemainingCr,
  totalSquadSize: t.totalSquadSize,
  overseasCount: t.overseasCount,
  teamType: 'FRANCHISE',
  gender: 'MEN',
  league: 'IPL',
  memberStatus: 'FRANCHISE',
  supportedFormats: ['IPL', 'T20'],
  logoUrl: null, // Only use licensed/provider-supplied franchise logos
  isPlaceholder: false,
  squadStatus: 'UNAVAILABLE',
  source: 'official-registry',
  sourceUrl: t.sourceUrl || 'https://www.iplt20.com',
}));

/**
 * All 12 ICC Full Member Test-playing nations (also Men's T20I Full Members).
 */
const FULL_MEMBER_TEAMS = [
  { teamId: 'ind-men', name: 'India', shortName: 'IND', country: 'India', flagCode: 'in' },
  { teamId: 'aus-men', name: 'Australia', shortName: 'AUS', country: 'Australia', flagCode: 'au' },
  { teamId: 'eng-men', name: 'England', shortName: 'ENG', country: 'England', flagCode: 'gb-eng' },
  { teamId: 'rsa-men', name: 'South Africa', shortName: 'SA', country: 'South Africa', flagCode: 'za' },
  { teamId: 'nz-men', name: 'New Zealand', shortName: 'NZ', country: 'New Zealand', flagCode: 'nz' },
  { teamId: 'pak-men', name: 'Pakistan', shortName: 'PAK', country: 'Pakistan', flagCode: 'pk' },
  { teamId: 'sl-men', name: 'Sri Lanka', shortName: 'SL', country: 'Sri Lanka', flagCode: 'lk' },
  { teamId: 'ban-men', name: 'Bangladesh', shortName: 'BAN', country: 'Bangladesh', flagCode: 'bd' },
  { teamId: 'wi-men', name: 'West Indies', shortName: 'WI', country: 'West Indies', flagCode: null },
  { teamId: 'zim-men', name: 'Zimbabwe', shortName: 'ZIM', country: 'Zimbabwe', flagCode: 'zw' },
  { teamId: 'afg-men', name: 'Afghanistan', shortName: 'AFG', country: 'Afghanistan', flagCode: 'af' },
  { teamId: 'ire-men', name: 'Ireland', shortName: 'IRE', country: 'Ireland', flagCode: 'ie' },
].map((t) => ({
  ...t,
  teamType: 'INTERNATIONAL',
  gender: 'MEN',
  league: 'TEST',
  memberStatus: 'FULL_MEMBER',
  supportedFormats: ['TEST', 'ODI', 'T20I'],
  logoUrl: flagUrl(t.flagCode),
  isPlaceholder: false,
  squadStatus: 'UNAVAILABLE',
  aliases: [t.name, t.shortName, `${t.name} Men`],
  source: 'official-registry',
  sourceUrl: 'https://www.icc-cricket.com',
}));

/**
 * Core ICC Associate T20I nations baseline.
 * Additional recognised teams are fetched dynamically via CricketData.org `/v1/countries` when configured.
 */
const ASSOCIATE_T20I_TEAMS = [
  { teamId: 'ned-men', name: 'Netherlands', shortName: 'NED', country: 'Netherlands', flagCode: 'nl' },
  { teamId: 'sco-men', name: 'Scotland', shortName: 'SCO', country: 'Scotland', flagCode: 'gb-sct' },
  { teamId: 'nep-men', name: 'Nepal', shortName: 'NEP', country: 'Nepal', flagCode: 'np' },
  { teamId: 'usa-men', name: 'United States', shortName: 'USA', country: 'United States', flagCode: 'us' },
  { teamId: 'nam-men', name: 'Namibia', shortName: 'NAM', country: 'Namibia', flagCode: 'na' },
  { teamId: 'oma-men', name: 'Oman', shortName: 'OMA', country: 'Oman', flagCode: 'om' },
  { teamId: 'uae-men', name: 'United Arab Emirates', shortName: 'UAE', country: 'United Arab Emirates', flagCode: 'ae' },
].map((t) => ({
  ...t,
  teamType: 'INTERNATIONAL',
  gender: 'MEN',
  league: 'T20I',
  memberStatus: 'ASSOCIATE',
  supportedFormats: ['T20I', 'ODI'],
  logoUrl: flagUrl(t.flagCode),
  isPlaceholder: false,
  squadStatus: 'UNAVAILABLE',
  aliases: [t.name, t.shortName],
  source: 'official-registry',
  sourceUrl: 'https://www.icc-cricket.com',
}));

function getAllOfficialCatalogTeams() {
  return [...IPL_TEAMS, ...FULL_MEMBER_TEAMS, ...ASSOCIATE_T20I_TEAMS];
}

module.exports = {
  IPL_TEAMS,
  FULL_MEMBER_TEAMS,
  ASSOCIATE_T20I_TEAMS,
  getAllOfficialCatalogTeams,
};
