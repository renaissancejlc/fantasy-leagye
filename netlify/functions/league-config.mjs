import { json } from './_shared/notifications.mjs';
import { readLeagueConfig } from './_shared/league-config.mjs';

export default async (request) => {
  if (request.method !== 'GET') return json({ ok: false, error: 'Method Not Allowed' }, 405);
  try {
    const key = process.env.SHEETOPS_VOTES_API_KEY;
    if (!key) return json({ ok: false, error: 'League configuration is unavailable' }, 503);
    return json({ ok: true, config: await readLeagueConfig(key) });
  } catch (error) {
    console.error('[leagueConfig]', error);
    return json({ ok: false, error: 'Could not load league configuration' }, 502);
  }
};

