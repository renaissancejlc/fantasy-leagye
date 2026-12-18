import { appendSheetOpsRow, normalize, sheetOpsRows } from './notifications.mjs';

export const DEFAULT_MEMBERS = ['River', 'Julio', 'Callie', 'Kevin', 'Dustin', 'Raphy', 'Daisy', 'Tariq', 'Dad', 'Christian', 'Utsav', 'Simon'];
export const DEFAULT_CONFIG = {
  draftStart: '2026-08-15T09:30:00-07:00',
  draftTimeZone: 'America/Los_Angeles',
  members: DEFAULT_MEMBERS,
  draftOrder: DEFAULT_MEMBERS,
  draftOrderSeason: '2026',
  draftRounds: 3,
  pickWindowHours: 12,
  draftActiveStartMinutes: 8 * 60,
  draftActiveEndMinutes: 23 * 60,
  commissionerName: 'Kevin',
  duesSeason: '2026',
  venmoHandle: 'reny-carr',
  paidMembers: DEFAULT_MEMBERS.filter((name) => name !== 'River'),
  prizeDistribution: { season: '2027', firstPlace: 60, secondPlace: 25, thirdPlace: 15 },
  currentMotion: {
    id: '2027-league-format', title: '2027 League Format',
    question: 'Should the 2027 season use a keeper-league format or a non-keeper format? If keeper league wins, we will hold a separate follow-up vote to determine how many players each team may keep.',
    createdAt: '2026-08-19T09:30:00-07:00', proposedBy: 'Simon', seasonBucket: '2027',
    windowHours: 168, choiceLabels: { Yes: 'Keeper League', No: 'Non-Keeper League', Abstain: 'Abstain' }, expedited: false,
  },
};

export const readLeagueConfig = async (key) => {
  const rows = await sheetOpsRows(18, 'Results', key);
  const configs = rows.filter((row) => normalize(row.type) === 'league-config')
    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
  if (!configs.length) return structuredClone(DEFAULT_CONFIG);
  try {
    const stored = JSON.parse(configs[0].config || '{}');
    return {
      ...structuredClone(DEFAULT_CONFIG), ...stored,
      members: Array.isArray(stored.members) && stored.members.length ? stored.members : DEFAULT_MEMBERS,
      draftOrder: Array.isArray(stored.draftOrder) && stored.draftOrder.length ? stored.draftOrder : (Array.isArray(stored.members) && stored.members.length ? stored.members : DEFAULT_MEMBERS),
      prizeDistribution: { ...DEFAULT_CONFIG.prizeDistribution, ...(stored.prizeDistribution || {}) },
      currentMotion: stored.currentMotion === null
        ? null
        : { ...DEFAULT_CONFIG.currentMotion, ...(stored.currentMotion || {}) },
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
};

export const writeLeagueConfig = async (key, config, updatedBy = 'Reny') => {
  const updatedAt = new Date().toISOString();
  await appendSheetOpsRow(18, 'Results', {
    type: 'league-config', config: JSON.stringify(config), updatedAt, updatedBy,
  }, key);
  return { ...config, updatedAt };
};
