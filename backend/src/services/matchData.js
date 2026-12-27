const DEMO_MATCH_CONFIG = {
  matchId: 'demo',
  title: 'Mumbai Mavericks vs Bengaluru Royals',
  format: 'T20',
  venue: 'Krikbuzz International Stadium, Mumbai',
  maxOvers: 20,
  teamA: {
    name: 'Mumbai Mavericks',
    short: 'MMV',
    batters: [
      'Aarav Sharma',
      'Rohan Kulkarni',
      'Vikramaditya Rao',
      'Karan Mehra',
      'Siddharth Nair',
      'Devansh Patel',
      'Harshvardhan Joshi',
      'Nikhil Deshmukh',
      'Pranav Verma',
      'Kabir Malhotra',
      'Arjun Iyer',
    ],
    bowlers: [
      'Arjun Iyer',
      'Kabir Malhotra',
      'Pranav Verma',
      'Harshvardhan Joshi',
      'Nikhil Deshmukh',
    ],
  },
  teamB: {
    name: 'Bengaluru Royals',
    short: 'BLR',
    batters: [
      'Vivaan Shetty',
      'Ananya Krishnan',
      'Reyansh Hegde',
      'Ishaan Gowda',
      'Dhruv Menon',
      'Tanmay Kulkarni',
      'Rishabh Bhat',
      'Kunal Raj',
      'Varun Murthy',
      'Sameer Rao',
      'Aditya Kamath',
    ],
    bowlers: [
      'Aditya Kamath',
      'Sameer Rao',
      'Varun Murthy',
      'Kunal Raj',
      'Rishabh Bhat',
    ],
  },
};

const SECONDARY_MATCH_CONFIG = {
  matchId: 'ind-aus-t20',
  title: 'India Legends vs Australia Strikers',
  format: 'T20',
  venue: 'Eden Gardens, Kolkata',
  maxOvers: 20,
  teamA: {
    name: 'India Legends',
    short: 'IND',
    batters: [
      'Shubh Tiwari',
      'Yashwant Gill',
      'Raghav Kohli',
      'Manav Suryakumar',
      'Tejas Pandya',
      'Aryan Jadeja',
      'Omkar Rahul',
      'Lakshya Shami',
      'Neeraj Bumrah',
      'Samar Kuldeep',
      'Deepak Arshdeep',
    ],
    bowlers: [
      'Neeraj Bumrah',
      'Lakshya Shami',
      'Deepak Arshdeep',
      'Samar Kuldeep',
      'Tejas Pandya',
    ],
  },
  teamB: {
    name: 'Australia Strikers',
    short: 'AUS',
    batters: [
      'Liam Warner',
      'Noah Head',
      'Mason Marsh',
      'Lucas Maxwell',
      'Ethan Stoinis',
      'Jack Inglis',
      'Henry Green',
      'Oliver Cummins',
      'Caleb Starc',
      'Logan Hazlewood',
      'Owen Zampa',
    ],
    bowlers: [
      'Caleb Starc',
      'Oliver Cummins',
      'Logan Hazlewood',
      'Owen Zampa',
      'Henry Green',
    ],
  },
};

function getLineups(match) {
  const metaLineups = match?.metadata?.lineups || match?.metadata?.customLineups;
  if (metaLineups?.teamA?.batters?.length && metaLineups?.teamB?.batters?.length) {
    return metaLineups;
  }
  if (match?.matchId === SECONDARY_MATCH_CONFIG.matchId) {
    return {
      teamA: SECONDARY_MATCH_CONFIG.teamA,
      teamB: SECONDARY_MATCH_CONFIG.teamB,
    };
  }
  return {
    teamA: DEMO_MATCH_CONFIG.teamA,
    teamB: DEMO_MATCH_CONFIG.teamB,
  };
}

module.exports = {
  DEMO_MATCH_CONFIG,
  SECONDARY_MATCH_CONFIG,
  getLineups,
};
