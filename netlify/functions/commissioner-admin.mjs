import { json, normalize, pinMatches, readBody, sheetOpsRows } from './_shared/notifications.mjs';
import { readLeagueConfig, writeLeagueConfig } from './_shared/league-config.mjs';

const patchRows = async (connectionId, apiKey, tab, match, updates) => {
  const response = await fetch(`https://api.sheetops.app/v1/connections/${connectionId}/rows`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tab, match, updates }),
  });
  if (!response.ok) throw new Error(`SheetOps PATCH returned ${response.status}`);
  return response.json();
};

const requireCommissioner = async (pin, votesKey) => {
  const pins = await sheetOpsRows(18, 'Pins', votesKey);
  // Temporary commissioner access. Accept the existing testing-row spelling
  // while displaying the cleaner "Reny" name in the admin interface.
  const record = pins.find((row) => ['reny', 'reny test'].includes(normalize(row.voter)));
  return pinMatches(String(pin || ''), record);
};

const slug = (value) => normalize(value).replace(/\s+/g, '-').slice(0, 60);

export default async (request) => {
  if (request.method !== 'POST') return json({ ok: false, error: 'Method Not Allowed' }, 405);
  try {
    const votesKey = process.env.SHEETOPS_VOTES_API_KEY;
    const draftKey = process.env.SHEETOPS_DRAFT_API_KEY;
    if (!votesKey || !draftKey) return json({ ok: false, error: 'Admin service is not configured' }, 503);
    const body = await readBody(request);
    if (!(await requireCommissioner(body.pin, votesKey))) return json({ ok: false, error: 'Reny’s PIN is incorrect' }, 401);
    const action = String(body.action || 'status');
    let config = await readLeagueConfig(votesKey);
    if (action === 'status') return json({ ok: true, config });

    if (action === 'saveVote') {
      const title = String(body.title || '').trim();
      const question = String(body.question || '').trim();
      const proposedBy = String(body.proposedBy || 'Reny').trim();
      const seasonBucket = String(body.seasonBucket || '').trim();
      // The admin UI accepts whole days. Keep hours as the canonical stored
      // value so existing vote rows and notification logic remain compatible.
      const windowDays = body.windowDays != null ? Number(body.windowDays) : Number(body.windowHours) / 24;
      const windowHours = windowDays * 24;
      if (!title || !question || !seasonBucket) return json({ ok: false, error: 'Vote name, details, and season are required' }, 400);
      if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 90) return json({ ok: false, error: 'Voting window must be between 1 and 90 whole days' }, 400);
      const createdAt = new Date().toISOString();
      config.currentMotion = {
        id: `${slug(title)}-${Date.now()}`, title, question, proposedBy, seasonBucket, windowDays, windowHours, createdAt,
        choiceLabels: { Yes: String(body.yesLabel || 'Yes').trim() || 'Yes', No: String(body.noLabel || 'No').trim() || 'No', Abstain: 'Abstain' },
        expedited: Boolean(body.expedited),
      };
      config = await writeLeagueConfig(votesKey, config);
      return json({ ok: true, config, message: 'Vote published' });
    }

    if (action === 'saveDraft') {
      const draftStart = String(body.draftStart || '');
      if (Number.isNaN(new Date(draftStart).getTime())) return json({ ok: false, error: 'Enter a valid draft date and time' }, 400);
      config.draftStart = new Date(draftStart).toISOString();
      config = await writeLeagueConfig(votesKey, config);
      return json({ ok: true, config, message: 'Draft start updated' });
    }

    if (action === 'renameMember') {
      const oldName = String(body.oldName || '').trim();
      const newName = String(body.newName || '').trim();
      if (!oldName || !newName || normalize(oldName) === normalize(newName)) return json({ ok: false, error: 'Choose a member and enter a different new name' }, 400);
      if (config.members.some((name) => normalize(name) === normalize(newName))) return json({ ok: false, error: 'That member name already exists' }, 409);
      const draftRows = await sheetOpsRows(17, 'Draft', draftKey);
      const teamField = Object.keys(draftRows[0] || {}).find((key) => ['player', 'draftl'].includes(normalize(key))) || 'Player';
      await patchRows(17, draftKey, 'Draft', { [teamField]: oldName }, { [teamField]: newName });
      const pinRows = await sheetOpsRows(18, 'Pins', votesKey);
      const pinRecord = pinRows.find((row) => normalize(row.voter) === normalize(oldName));
      if (pinRecord) await patchRows(18, votesKey, 'Pins', { voter: pinRecord.voter }, { voter: newName, updatedAt: new Date().toISOString() });
      config.members = config.members.map((name) => normalize(name) === normalize(oldName) ? newName : name);
      config = await writeLeagueConfig(votesKey, config);
      return json({ ok: true, config, message: `${oldName} renamed to ${newName}` });
    }

    if (action === 'resetPin') {
      const member = String(body.member || '').trim();
      if (!member) return json({ ok: false, error: 'Choose a member' }, 400);
      const pinRows = await sheetOpsRows(18, 'Pins', votesKey);
      const record = pinRows.find((row) => normalize(row.voter) === normalize(member));
      if (!record) return json({ ok: false, error: 'No PIN record was found for that member' }, 404);
      await patchRows(18, votesKey, 'Pins', { voter: record.voter }, { salt: '', pinHash: '', rawPin: '', updatedAt: new Date().toISOString() });
      return json({ ok: true, message: `${member} can now create a new PIN` });
    }
    return json({ ok: false, error: 'Unknown admin action' }, 400);
  } catch (error) {
    console.error('[commissionerAdmin]', error);
    return json({ ok: false, error: 'Commissioner action failed. No further changes were attempted.' }, 502);
  }
};

