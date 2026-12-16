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

const authenticateAdmin = async (pin, votesKey, authMode, commissionerName) => {
  const pins = await sheetOpsRows(18, 'Pins', votesKey);
  const developerMode = authMode === 'developer';
  const acceptedNames = developerMode ? ['reny', 'reny test'] : [normalize(commissionerName || 'Kevin')];
  const record = pins.find((row) => acceptedNames.includes(normalize(row.voter)));
  return pinMatches(String(pin || ''), record) ? (developerMode ? 'Reny' : commissionerName || 'Kevin') : '';
};

const slug = (value) => normalize(value).replace(/\s+/g, '-').slice(0, 60);

export const zonedLocalToUtc = (localValue, timeZone) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localValue)) throw new Error('Invalid local date and time');
  new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date()); // validates IANA zone
  const [datePart, timePart] = localValue.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = timePart.split(':').map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = target;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
    const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    const correction = target - shown;
    guess += correction;
    if (correction === 0) break;
  }
  const verified = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
  if (Number(verified.year) !== year || Number(verified.month) !== month || Number(verified.day) !== day || Number(verified.hour) !== hour || Number(verified.minute) !== minute) {
    throw new Error('Local time does not exist in this timezone');
  }
  return new Date(guess);
};

export default async (request) => {
  if (request.method !== 'POST') return json({ ok: false, error: 'Method Not Allowed' }, 405);
  try {
    const votesKey = process.env.SHEETOPS_VOTES_API_KEY;
    const draftKey = process.env.SHEETOPS_DRAFT_API_KEY;
    if (!votesKey || !draftKey) return json({ ok: false, error: 'Admin service is not configured' }, 503);
    const body = await readBody(request);
    const authMode = body.authMode === 'developer' ? 'developer' : 'commissioner';
    let config = await readLeagueConfig(votesKey);
    const adminName = await authenticateAdmin(body.pin, votesKey, authMode, config.commissionerName);
    if (!adminName) return json({ ok: false, error: `${authMode === 'developer' ? 'Reny' : config.commissionerName || 'Commissioner'}’s PIN is incorrect` }, 401);
    const action = String(body.action || 'status');
    if (action === 'status') return json({ ok: true, config, adminName });

    if (action === 'assignCommissioner') {
      if (authMode !== 'developer') return json({ ok: false, error: 'Only Reny’s developer access can change the commissioner' }, 403);
      const requestedName = String(body.commissionerName || '').trim();
      const commissionerName = config.members.find((name) => normalize(name) === normalize(requestedName));
      if (!commissionerName) return json({ ok: false, error: 'Choose a current league member' }, 400);
      const pins = await sheetOpsRows(18, 'Pins', votesKey);
      const pinRecord = pins.find((row) => normalize(row.voter) === normalize(commissionerName));
      if (!pinRecord?.salt || !pinRecord?.pinHash) return json({ ok: false, error: `${commissionerName} must create a PIN before becoming commissioner` }, 409);
      config.commissionerName = commissionerName;
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: `${commissionerName} is now the commissioner` });
    }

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
      if (!config.members.some((name) => normalize(name) === normalize(proposedBy))) return json({ ok: false, error: 'Proposed by must be a current league member' }, 400);
      if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 90) return json({ ok: false, error: 'Voting window must be between 1 and 90 whole days' }, 400);
      const createdAt = new Date().toISOString();
      config.currentMotion = {
        id: `${slug(title)}-${Date.now()}`, title, question, proposedBy, seasonBucket, windowDays, windowHours, createdAt,
        choiceLabels: { Yes: String(body.yesLabel || 'Yes').trim() || 'Yes', No: String(body.noLabel || 'No').trim() || 'No', Abstain: 'Abstain' },
        expedited: Boolean(body.expedited),
      };
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: 'Vote published' });
    }

    if (action === 'saveDraft') {
      const draftLocalDateTime = String(body.draftLocalDateTime || '');
      const draftTimeZone = String(body.draftTimeZone || 'America/Los_Angeles');
      let draftStart;
      try { draftStart = zonedLocalToUtc(draftLocalDateTime, draftTimeZone); }
      catch { return json({ ok: false, error: 'Enter a valid draft date, time, and timezone' }, 400); }
      config.draftStart = draftStart.toISOString();
      config.draftTimeZone = draftTimeZone;
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: 'Draft start updated' });
    }

    if (action === 'saveDues') {
      const duesSeason = String(body.duesSeason || '').trim();
      const venmoHandle = String(body.venmoHandle || '').trim().replace(/^https?:\/\/(?:www\.)?venmo\.com\//i, '').replace(/^@/, '').replace(/\/$/, '');
      const requestedPaid = Array.isArray(body.paidMembers) ? body.paidMembers.map(String) : [];
      if (!/^\d{4}$/.test(duesSeason)) return json({ ok: false, error: 'Enter a four-digit dues season' }, 400);
      if (!/^[a-zA-Z0-9._-]{2,64}$/.test(venmoHandle)) return json({ ok: false, error: 'Enter a valid Venmo username, such as @kevin-carr' }, 400);
      const memberByName = new Map(config.members.map((name) => [normalize(name), name]));
      if (requestedPaid.some((name) => !memberByName.has(normalize(name)))) return json({ ok: false, error: 'Dues list contains an unknown league member' }, 400);
      config.duesSeason = duesSeason;
      config.venmoHandle = venmoHandle;
      config.paidMembers = [...new Set(requestedPaid.map((name) => memberByName.get(normalize(name))))];
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: `Dues saved for ${duesSeason}` });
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
      config.paidMembers = (config.paidMembers || []).map((name) => normalize(name) === normalize(oldName) ? newName : name);
      if (normalize(config.commissionerName) === normalize(oldName)) config.commissionerName = newName;
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: `${oldName} renamed to ${newName}` });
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

