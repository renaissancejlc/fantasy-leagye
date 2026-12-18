import { appendSheetOpsRow, json, normalize, pinMatches, postDiscord, readBody, sheetOpsRows } from './_shared/notifications.mjs';
import { DEFAULT_CONFIG, readLeagueConfig, writeLeagueConfig } from './_shared/league-config.mjs';

const patchRows = async (connectionId, apiKey, tab, match, updates) => {
  const response = await fetch(`https://api.sheetops.app/v1/connections/${connectionId}/rows`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tab, match, updates }),
  });
  if (!response.ok) throw new Error(`SheetOps PATCH returned ${response.status}`);
  return response.json();
};

const deleteRows = async (connectionId, apiKey, tab, where) => {
  const response = await fetch(`https://api.sheetops.app/v1/connections/${connectionId}/rows`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ tab, where }),
  });
  if (!response.ok && response.status !== 404) throw new Error(`SheetOps DELETE returned ${response.status}`);
};

const draftTeamField = (rows) => Object.keys(rows[0] || {}).find((key) => ['player', 'draftl'].includes(normalize(key))) ||
  Object.keys(rows[0] || {}).find((key) => !/^round\s+\d+$/i.test(key));

const draftContext = (rows, config) => {
  const rounds = Math.max(1, Math.min(20, Number(config.draftRounds || 3)));
  const order = config.draftOrder?.length ? config.draftOrder : config.members || [];
  const teamField = draftTeamField(rows);
  const rowByTeam = new Map(rows.map((row) => [normalize(row?.[teamField]), row]));
  const cells = [];
  for (let round = 1; round <= rounds; round += 1) {
    order.forEach((team, teamIndex) => cells.push({
      pickNumber: ((round - 1) * order.length) + teamIndex + 1,
      round, team, row: rowByTeam.get(normalize(team)), column: `Round ${round}`,
      value: String(rowByTeam.get(normalize(team))?.[`Round ${round}`] || '').trim(),
    }));
  }
  const firstEmptyIndex = cells.findIndex((cell) => !cell.value);
  const nextPick = firstEmptyIndex < 0 ? cells.length + 1 : firstEmptyIndex + 1;
  const hasGap = firstEmptyIndex >= 0 && cells.slice(firstEmptyIndex + 1).some((cell) => cell.value);
  return { rounds, order, teamField, cells, nextPick, hasGap };
};

const clearDraftArtifacts = async ({ draftKey, votesKey, pickNumbers, logs = [], results = [] }) => {
  for (const pickNumber of pickNumbers) {
    try {
      if (logs.some((row) => Number(row.pickNumber) === pickNumber)) {
        await deleteRows(17, draftKey, 'DraftLog', { pickNumber });
      }
      const matches = results.filter((row) => Number(row.pickNumber) === pickNumber ||
        String(row.notifiedKey || '').startsWith(`draft-auto-pass-${pickNumber}`) ||
        (String(row.notifiedKey || '').startsWith('draft-') && String(row.notifiedKey).includes(`-${pickNumber}-`)) ||
        String(row.operationKey || '').startsWith(`draft-auto-pass-intent-${pickNumber}`));
      for (const row of matches) {
        if (row.notifiedKey) await deleteRows(18, votesKey, 'Results', { notifiedKey: row.notifiedKey });
        else if (row.operationKey) await deleteRows(18, votesKey, 'Results', { operationKey: row.operationKey });
      }
    } catch (error) {
      console.error(`[commissionerAdmin] cleanup failed for draft pick ${pickNumber}`, error);
    }
  }
};

const authenticateAdmin = async (pin, votesKey, authMode, commissionerName) => {
  const pins = await sheetOpsRows(18, 'Pins', votesKey);
  const developerMode = authMode === 'developer';
  const acceptedNames = developerMode ? ['reny', 'reny test'] : [normalize(commissionerName || 'Kevin')];
  const record = pins.find((row) => acceptedNames.includes(normalize(row.voter)));
  return pinMatches(String(pin || ''), record) ? (developerMode ? 'Reny' : commissionerName || 'Kevin') : '';
};

const slug = (value) => normalize(value).replace(/\s+/g, '-').slice(0, 60);

const upcomingLeagueSeason = (now = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric',
  }).formatToParts(now).map((part) => [part.type, part.value]));
  const year = Number(parts.year);
  return Number(parts.month) >= 9 ? year + 1 : year;
};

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
    let config;
    let configUnavailable = false;
    try {
      config = await readLeagueConfig(votesKey);
    } catch (error) {
      configUnavailable = true;
      config = structuredClone(DEFAULT_CONFIG);
      console.error('[commissionerAdmin] league config unavailable', error);
    }
    if (configUnavailable && authMode !== 'developer') {
      return json({ ok: false, error: 'League settings are temporarily unavailable. Please try again shortly.' }, 503);
    }
    const adminName = await authenticateAdmin(body.pin, votesKey, authMode, config.commissionerName);
    if (!adminName) return json({ ok: false, error: `${authMode === 'developer' ? 'Reny' : config.commissionerName || 'Commissioner'}’s PIN is incorrect` }, 401);
    const action = String(body.action || 'status');
    if (action === 'status') return json({ ok: true, config, adminName, configUnavailable });
    if (configUnavailable) {
      return json({ ok: false, error: 'Developer access is available in read-only mode until league settings reconnect.' }, 503);
    }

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
      if (body.confirmedImmutable !== true) return json({ ok: false, error: 'Confirm that the vote is final and cannot be edited' }, 400);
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

    if (action === 'deleteActiveVote') {
      if (body.confirmedDelete !== true) return json({ ok: false, error: 'Confirm the permanent vote deletion' }, 400);
      const motion = config.currentMotion;
      if (!motion?.id) return json({ ok: false, error: 'There is no active vote to delete' }, 409);
      if (body.motionId && String(body.motionId) !== String(motion.id)) {
        return json({ ok: false, error: 'The active vote changed. Reload and review it before deleting.' }, 409);
      }

      const deletedAt = new Date().toISOString();
      const deletion = { id: String(motion.id), seasonBucket: String(motion.seasonBucket || ''), title: String(motion.title || motion.id), deletedAt, deletedBy: adminName };
      config.deletedMotions = [...(Array.isArray(config.deletedMotions) ? config.deletedMotions : []).filter((item) => !(String(item.id) === deletion.id && String(item.seasonBucket) === deletion.seasonBucket)), deletion];
      config.currentMotion = null;
      config = await writeLeagueConfig(votesKey, config, adminName);

      const warnings = [];
      try {
        await deleteRows(18, votesKey, 'Votes', { motionId: deletion.id, seasonBucket: deletion.seasonBucket });
      } catch (error) {
        console.error('[commissionerAdmin] ballot cleanup failed', error);
        warnings.push('Stored ballots could not be physically removed, but they are invalidated and hidden.');
      }
      try {
        await appendSheetOpsRow(18, 'Results', { type: 'vote-deleted', motionId: deletion.id, seasonBucket: deletion.seasonBucket, motionTitle: deletion.title, deletedAt, deletedBy: adminName }, votesKey);
      } catch (error) {
        console.error('[commissionerAdmin] deletion audit failed', error);
        warnings.push('The deletion audit entry could not be recorded.');
      }
      try {
        if (!process.env.VOTES_DISCORD_WEBHOOK_URL) throw new Error('Votes Discord webhook is not configured');
        await postDiscord(process.env.VOTES_DISCORD_WEBHOOK_URL, `🗑️ **League Vote Removed**\n**${deletion.title}** was withdrawn by ${adminName} because it was published incorrectly. It is no longer active, and its ballots and result notifications have been canceled.`);
      } catch (error) {
        console.error('[commissionerAdmin] deletion notification failed', error);
        warnings.push('The vote was deleted, but the Discord notice could not be sent.');
      }
      return json({ ok: true, config, adminName, message: warnings.length ? `Vote deleted. ${warnings.join(' ')}` : 'Vote deleted and the league was notified on Discord.' });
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

    if (action === 'saveDraftOrder') {
      const draftStart = new Date(config.draftStart);
      if (!Number.isFinite(draftStart.getTime())) return json({ ok: false, error: 'Set a valid upcoming draft date before changing its order' }, 409);
      if (Date.now() >= draftStart.getTime()) return json({ ok: false, error: 'Draft order is locked once the scheduled draft begins' }, 409);
      const requestedOrder = Array.isArray(body.draftOrder) ? body.draftOrder.map((name) => String(name || '').trim()) : [];
      const memberByName = new Map(config.members.map((name) => [normalize(name), name]));
      const normalizedOrder = requestedOrder.map(normalize);
      const normalizedMembers = config.members.map(normalize);
      if (requestedOrder.length !== config.members.length || new Set(normalizedOrder).size !== normalizedMembers.length ||
          normalizedMembers.some((name) => !normalizedOrder.includes(name))) {
        return json({ ok: false, error: 'Draft order must contain every current member exactly once' }, 400);
      }
      const canonicalOrder = normalizedOrder.map((name) => memberByName.get(name));
      const draftRows = await sheetOpsRows(17, 'Draft', draftKey);
      const teamField = Object.keys(draftRows[0] || {}).find((key) => ['player', 'draftl'].includes(normalize(key))) ||
        Object.keys(draftRows[0] || {}).find((key) => !/^round\s+\d+$/i.test(key));
      const sheetTeams = draftRows.map((row) => normalize(row?.[teamField])).filter(Boolean);
      if (!teamField || canonicalOrder.some((name) => !sheetTeams.includes(normalize(name)))) {
        return json({ ok: false, error: 'Draft sheet members do not match the league roster' }, 409);
      }
      const draftTimeZone = config.draftTimeZone || 'America/Los_Angeles';
      const draftOrderSeason = new Intl.DateTimeFormat('en-US', { timeZone: draftTimeZone, year: 'numeric' }).format(draftStart);
      config.draftOrder = canonicalOrder;
      config.draftOrderSeason = draftOrderSeason;
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: `${draftOrderSeason} draft order saved` });
    }

    if (action === 'saveDraftClock') {
      const draftStart = new Date(config.draftStart);
      if (!Number.isFinite(draftStart.getTime()) || Date.now() >= draftStart.getTime()) {
        return json({ ok: false, error: 'Draft clock settings are locked once the scheduled draft begins' }, 409);
      }
      const pickWindowHours = Number(body.pickWindowHours);
      const draftActiveStartMinutes = Number(body.draftActiveStartMinutes);
      const draftActiveEndMinutes = Number(body.draftActiveEndMinutes);
      if (!Number.isFinite(pickWindowHours) || pickWindowHours < 0.25 || pickWindowHours > 72) {
        return json({ ok: false, error: 'Pick time must be between 15 minutes and 72 hours' }, 400);
      }
      if (!Number.isInteger(draftActiveStartMinutes) || !Number.isInteger(draftActiveEndMinutes) ||
          draftActiveStartMinutes < 0 || draftActiveEndMinutes > 24 * 60 ||
          draftActiveEndMinutes - draftActiveStartMinutes < 60) {
        return json({ ok: false, error: 'Active hours must form a daily window of at least one hour' }, 400);
      }
      config.pickWindowHours = pickWindowHours;
      config.draftActiveStartMinutes = draftActiveStartMinutes;
      config.draftActiveEndMinutes = draftActiveEndMinutes;
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: 'Draft clock settings saved' });
    }

    if (action === 'saveDraftRounds') {
      const draftStart = new Date(config.draftStart);
      if (!Number.isFinite(draftStart.getTime()) || Date.now() >= draftStart.getTime()) {
        return json({ ok: false, error: 'The number of rounds is locked once the scheduled draft begins' }, 409);
      }
      const draftRounds = Number(body.draftRounds);
      if (!Number.isInteger(draftRounds) || draftRounds < 1 || draftRounds > 20) {
        return json({ ok: false, error: 'Draft rounds must be a whole number from 1 to 20' }, 400);
      }
      config.draftRounds = draftRounds;
      delete config.draftClockOverride;
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: `Draft set to ${draftRounds} round${draftRounds === 1 ? '' : 's'}` });
    }

    if (action === 'setDraftPick') {
      if (body.confirmed !== true) return json({ ok: false, error: 'Confirm the commissioner draft correction' }, 400);
      const [draftRows, logs, results] = await Promise.all([
        sheetOpsRows(17, 'Draft', draftKey), sheetOpsRows(17, 'DraftLog', draftKey), sheetOpsRows(18, 'Results', votesKey),
      ]);
      const draft = draftContext(draftRows, config);
      if (!draft.teamField || draft.order.some((team) => !draft.cells.some((cell) => cell.team === team && cell.row))) {
        return json({ ok: false, error: 'Draft sheet members do not match the configured draft order' }, 409);
      }
      if (draft.hasGap) return json({ ok: false, error: 'The draft board already contains a gap. Use Reset draft from pick to repair it first.' }, 409);
      const team = draft.order.find((name) => normalize(name) === normalize(body.team));
      const round = Number(body.round);
      const cell = draft.cells.find((item) => item.team === team && item.round === round);
      if (!team || !cell) return json({ ok: false, error: 'Choose a valid manager and round' }, 400);
      const requested = String(body.pick || '').trim();
      const command = normalize(requested);
      if (!requested) return json({ ok: false, error: 'Enter a player name, PASS, or RESET' }, 400);

      if (command === 'reset') {
        if (!cell.value) return json({ ok: false, error: 'That draft slot is already empty' }, 409);
        if (cell.pickNumber !== draft.nextPick - 1) {
          return json({ ok: false, error: `Pick ${cell.pickNumber} is not the latest completed pick. Use Reset draft from pick ${cell.pickNumber} to safely clear it and everything after it.` }, 409);
        }
        await patchRows(17, draftKey, 'Draft', { [draft.teamField]: cell.row[draft.teamField] }, { [cell.column]: '' });
        await clearDraftArtifacts({ draftKey, votesKey, pickNumbers: [cell.pickNumber], logs, results });
        config.draftClockOverride = { pickNumber: cell.pickNumber, startedAt: new Date().toISOString(), resetBy: adminName };
        config = await writeLeagueConfig(votesKey, config, adminName);
        let warning = '';
        try {
          if (!process.env.DRAFT_DISCORD_WEBHOOK_URL) throw new Error('Draft Discord webhook is not configured');
          await postDiscord(process.env.DRAFT_DISCORD_WEBHOOK_URL, `↩️ **Draft pick reset** — ${adminName} cleared Round ${round}, Pick ${cell.pickNumber} for **${team}**. ${team} is back on the clock.`);
        } catch (error) { console.error('[commissionerAdmin] reset notification failed', error); warning = ' The reset succeeded, but Discord could not be notified.'; }
        return json({ ok: true, config, adminName, message: `Pick ${cell.pickNumber} reset. ${team} is back on the clock.${warning}` });
      }

      if (!cell.value && cell.pickNumber !== draft.nextPick) {
        return json({ ok: false, error: `The next available slot is pick ${draft.nextPick}. Use Reset draft from pick if the board needs to rewind.` }, 409);
      }
      const storedPick = command === 'pass' ? 'PASS' : requested;
      if (command !== 'pass' && draft.cells.some((item) => item.pickNumber !== cell.pickNumber && normalize(item.value) === command)) {
        return json({ ok: false, error: `${requested} is already on the draft board` }, 409);
      }
      const priorLogs = logs.filter((row) => Number(row.pickNumber) === cell.pickNumber)
        .sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));
      const submittedAt = priorLogs[0]?.submittedAt || new Date().toISOString();
      await patchRows(17, draftKey, 'Draft', { [draft.teamField]: cell.row[draft.teamField] }, { [cell.column]: storedPick });
      await clearDraftArtifacts({ draftKey, votesKey, pickNumbers: [cell.pickNumber], logs, results });
      await appendSheetOpsRow(17, 'DraftLog', {
        pickNumber: cell.pickNumber, round, team, pick: storedPick,
        status: command === 'pass' ? 'PASSED' : 'PICKED', submittedAt,
        windowHours: Number(config.pickWindowHours || 12), source: 'COMMISSIONER', updatedBy: adminName,
      }, draftKey);
      let warning = '';
      try {
        if (!process.env.DRAFT_DISCORD_WEBHOOK_URL) throw new Error('Draft Discord webhook is not configured');
        await postDiscord(process.env.DRAFT_DISCORD_WEBHOOK_URL, `🛠️ **Commissioner draft update** — ${adminName} set Round ${round}, Pick ${cell.pickNumber} for **${team}** to **${storedPick}**.`);
      } catch (error) { console.error('[commissionerAdmin] correction notification failed', error); warning = ' The correction succeeded, but Discord could not be notified.'; }
      return json({ ok: true, config, adminName, message: `Round ${round}, ${team} updated to ${storedPick}.${warning}` });
    }

    if (action === 'resetDraftFromPick') {
      if (body.confirmedReset !== true) return json({ ok: false, error: 'Confirm the permanent draft rewind' }, 400);
      const [draftRows, logs, results] = await Promise.all([
        sheetOpsRows(17, 'Draft', draftKey), sheetOpsRows(17, 'DraftLog', draftKey), sheetOpsRows(18, 'Results', votesKey),
      ]);
      const draft = draftContext(draftRows, config);
      const pickNumber = Number(body.pickNumber);
      if (!Number.isInteger(pickNumber) || pickNumber < 1 || pickNumber > draft.cells.length) {
        return json({ ok: false, error: `Choose a pick from 1 to ${draft.cells.length}` }, 400);
      }
      if (pickNumber > draft.nextPick) {
        return json({ ok: false, error: `Pick ${pickNumber} has not been reached. The current draft position is pick ${draft.nextPick}.` }, 409);
      }
      const target = draft.cells[pickNumber - 1];
      if (!draft.teamField || !target?.row) return json({ ok: false, error: 'Draft sheet members do not match the configured order' }, 409);
      const affected = draft.cells.filter((cell) => cell.pickNumber >= pickNumber);
      for (const cell of [...affected].reverse()) {
        if (cell.value) await patchRows(17, draftKey, 'Draft', { [draft.teamField]: cell.row[draft.teamField] }, { [cell.column]: '' });
      }
      await clearDraftArtifacts({ draftKey, votesKey, pickNumbers: affected.map((cell) => cell.pickNumber), logs, results });
      config.draftClockOverride = { pickNumber, startedAt: new Date().toISOString(), resetBy: adminName };
      config = await writeLeagueConfig(votesKey, config, adminName);
      let warning = '';
      try {
        if (!process.env.DRAFT_DISCORD_WEBHOOK_URL) throw new Error('Draft Discord webhook is not configured');
        await postDiscord(process.env.DRAFT_DISCORD_WEBHOOK_URL, `⏪ **Draft reset** — ${adminName} reset the draft from Round ${target.round}, Pick ${pickNumber}. Everything before that pick remains unchanged; that pick and all later picks were cleared. **${target.team}** is back on the clock.`);
      } catch (error) { console.error('[commissionerAdmin] rewind notification failed', error); warning = ' The rewind succeeded, but Discord could not be notified.'; }
      return json({ ok: true, config, adminName, message: `Draft reset from pick ${pickNumber}. ${target.team} is back on the clock.${warning}` });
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

    if (action === 'saveVenmo') {
      const venmoHandle = String(body.venmoHandle || '').trim().replace(/^https?:\/\/(?:www\.)?venmo\.com\//i, '').replace(/^@/, '').replace(/\/$/, '');
      if (!/^[a-zA-Z0-9._-]{2,64}$/.test(venmoHandle)) return json({ ok: false, error: 'Enter a valid Venmo username, such as @kevin-carr' }, 400);
      config.venmoHandle = venmoHandle;
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: 'Venmo account saved' });
    }

    if (action === 'saveDuesPayments') {
      const duesSeason = String(body.duesSeason || '').trim();
      const requestedPaid = Array.isArray(body.paidMembers) ? body.paidMembers.map(String) : [];
      if (!/^\d{4}$/.test(duesSeason)) return json({ ok: false, error: 'Enter a four-digit dues season' }, 400);
      const memberByName = new Map(config.members.map((name) => [normalize(name), name]));
      if (requestedPaid.some((name) => !memberByName.has(normalize(name)))) return json({ ok: false, error: 'Dues list contains an unknown league member' }, 400);
      config.duesSeason = duesSeason;
      config.paidMembers = [...new Set(requestedPaid.map((name) => memberByName.get(normalize(name))))];
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: `${duesSeason} payment checklist saved` });
    }

    if (action === 'savePrizeDistribution') {
      const season = Number(body.season);
      const editableSeason = upcomingLeagueSeason();
      const firstPlace = Number(body.firstPlace);
      const secondPlace = Number(body.secondPlace);
      const thirdPlace = Number(body.thirdPlace);
      const percentages = [firstPlace, secondPlace, thirdPlace];
      if (season !== editableSeason) {
        return json({ ok: false, error: `Only the upcoming ${editableSeason} prize distribution can be changed` }, 409);
      }
      if (percentages.some((value) => !Number.isFinite(value) || value < 0 || value > 100)) {
        return json({ ok: false, error: 'Each prize percentage must be between 0 and 100' }, 400);
      }
      if (Math.abs((firstPlace + secondPlace + thirdPlace) - 100) > 0.001) {
        return json({ ok: false, error: 'First, second, and third place must add up to exactly 100%' }, 400);
      }
      config.prizeDistribution = { season: String(season), firstPlace, secondPlace, thirdPlace };
      config = await writeLeagueConfig(votesKey, config, adminName);
      return json({ ok: true, config, adminName, message: `${season} prize distribution saved` });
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
      config.draftOrder = (config.draftOrder || config.members).map((name) => normalize(name) === normalize(oldName) ? newName : name);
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

