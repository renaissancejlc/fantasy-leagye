import React, { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';


// ---------------------------------------------------------------------------
// Caching + rate limit config
// ---------------------------------------------------------------------------
const API_TIMEOUT_MS = 10_000; // axios timeout
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes - votes cache freshness window
const PINS_TTL_MS = 60 * 1000; // PIN resets should become visible promptly
const MIN_REFRESH_INTERVAL_MS = 15 * 1000; // throttle manual refresh calls

const VOTES_CACHE_KEY = 'fantasy:votesCache';

const PINS_CACHE_KEY = 'fantasy:pinsCache';
const DISCORD_INVITE_URL = 'https://discord.gg/Q9JufrVbq';
const SHEETOPS_API_KEY = 'sk_live_40bd24a37303db3ee9ac84bc1c04afb0fcde';
const SHEETOPS_VOTES_CONNECTION_ID = 18;
const SHEETOPS_DIRECT_BASE_URL = `https://api.sheetops.app/v1/connections/${SHEETOPS_VOTES_CONNECTION_ID}`;
const SHEETOPS_PROXY_BASE_URL = SHEETOPS_DIRECT_BASE_URL;
const SHEETOPS_DEFAULT_TAB = 'Votes';
const USING_SHEETOPS_PROXY = false;
const sheetOpsHeaders = () => {
  if (USING_SHEETOPS_PROXY || !SHEETOPS_API_KEY) return {};
  return {
    Authorization: `Bearer ${SHEETOPS_API_KEY}`,
  };
};
const getSheetOpsRowsUrl = (tab = SHEETOPS_DEFAULT_TAB) => `${SHEETOPS_PROXY_BASE_URL}/rows?tab=${encodeURIComponent(tab)}`;
const VOTES_API = getSheetOpsRowsUrl('Votes');
const RESULTS_API = getSheetOpsRowsUrl('Results');
const NOTIFIED_KEY = 'fantasy:discordNotified';
const NOTIFIED_RESULT_KEY = 'fantasy:resultNotified';

function readNotifiedSet(key = NOTIFIED_KEY) {
  try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); }
  catch { return new Set(); }
}
function writeNotifiedSet(set, key = NOTIFIED_KEY) {
  try { localStorage.setItem(key, JSON.stringify(Array.from(set))); } catch {}
}

function readVotesCache() {
  try {
    const raw = localStorage.getItem(VOTES_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}
function writeVotesCache(data, etag) {
  try {
    const payload = { data, etag: etag || null, ts: Date.now() };
    localStorage.setItem(VOTES_CACHE_KEY, JSON.stringify(payload));
  } catch {}
}

function readPinsCache() {
  try {
    const raw = localStorage.getItem(PINS_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
function writePinsCache(map) {
  try {
    localStorage.setItem(PINS_CACHE_KEY, JSON.stringify(map));
  } catch {}
}
function upsertPinInCache(voter, rec) {
  const map = readPinsCache();
  map[voter] = { rec, ts: Date.now() };
  writePinsCache(map);
}
const hasStoredPin = (rec) => Boolean(rec?.salt && (rec?.pinHash || rec?.pinhash || rec?.hash));


// Axios instance with sane defaults
const http = axios.create({ timeout: API_TIMEOUT_MS });

const extractRows = (data) => {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.rows)) return data.rows;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.results)) return data.results;
  return [];
};

const sheetOpsAppend = (tab, row) => axios.post(
  `${SHEETOPS_PROXY_BASE_URL}/append`,
  { tab, row },
  { headers: sheetOpsHeaders() }
);

const sheetOpsDeleteRows = (tab, where) => axios.delete(
  `${SHEETOPS_PROXY_BASE_URL}/rows`,
  {
    headers: sheetOpsHeaders(),
    data: { tab, where },
  }
);

// Fixed season start (kickoff). Before this date = applies to THIS season.
// After this date = queued decision for NEXT season (but voting is locked in-season).
const SEASON_START_ISO = '2026-09-09T17:20:00-07:00';

const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);

// League members (one person, one vote per motion)
const FALLBACK_MEMBERS = [
  'Julio',
  'Callie',
  'Christian',
  'Dad',
  'Daisy',
  'Dustin',
  'Kevin',
  'Raphy',
  'River',
  'Simon',
  'Tariq',
  'Utsav'
];

// Early decision threshold: 12 voters -> 7 locks in an outcome immediately
const AUTO_DECISIVE_VOTES = 7;

// Sheet column keys for motion metadata (sheet uses 'propesedBy' typo)

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const normalize = (str) =>
  str?.toLowerCase().replace(/[^\w\s]/gi, '').replace(/\s+/g, ' ').trim();

const fmt = (d) =>
  new Date(d).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

// Date-only formatter (no time shown)
const fmtDate = (d) =>
  new Date(d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });

function formatDiscordMessage(r) {
  const lines = [];
  lines.push(`**League Vote Result**`);
  lines.push(`Motion: **${r.motionTitle || r.motionId}**`);
  lines.push(`Season: ${r.seasonBucket}`);
  lines.push(`Outcome: **${r.outcome}**`);
  lines.push(`Yes: ${r.yes} • No: ${r.no} • Abstain: ${r.abstain} • Total: ${r.total}`);
  if (r.deadline) lines.push(`Closed: ${fmt(r.deadline)}`);
  if (r.lastTimestamp) lines.push(`Last Activity: ${fmt(r.lastTimestamp)}`);
  return lines.join('\n');
}

async function notifyDiscord(r) {
  try {
    await axios.post('/api/notifyVote', {
      motionId: r.motionId,
      seasonBucket: r.seasonBucket,
    });
  } catch (err) {
    console.warn('Discord vote notification failed.', err?.message || err);
  }
}


// Treat YYYY-MM-DD as local midnight instead of UTC
const parseDateLocalIfDateOnly = (value) => {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0);
  }
  return new Date(value);
};

// --- PIN (voting code) helpers -------------------------------------------------
const getPinsUrl = () => getSheetOpsRowsUrl('Pins');

const toHex = (buffer) =>
  Array.prototype.map.call(new Uint8Array(buffer), (x) => x.toString(16).padStart(2, '0')).join('');

async function sha256Hex(str) {
  const enc = new TextEncoder();
  const data = enc.encode(str);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return toHex(hash);
}

function makeSalt(len = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let s = '';
  const arr = new Uint8Array(len);
  (crypto.getRandomValues ? crypto.getRandomValues(arr) : arr.fill(Math.floor(Math.random() * 256))).forEach((n) => {
    s += chars[n % chars.length];
  });
  return s;
}

async function saltedHash(pin, salt) {
  return sha256Hex(`${salt}:${pin}`);
}


const seasonStart = new Date(SEASON_START_ISO);
const getSeasonBucket = (now = new Date()) =>
  now < seasonStart ? `${seasonStart.getFullYear()}` : `${seasonStart.getFullYear() + 1}`;

// ---------------------------------------------------------------------------
// Current Motion (first vote)
// ---------------------------------------------------------------------------
const NO_ACTIVE_MOTION = {
  id: '', title: 'No Active Vote',
  question: 'There is no active league vote right now. Check back when the commissioner publishes the next motion.',
  createdAt: '1970-01-01T00:00:00.000Z', proposedBy: 'Commissioner', seasonBucket: '', windowHours: 0,
  choiceLabels: { Yes: 'Yes', No: 'No', Abstain: 'Abstain' }, expedited: false,
};

// Presentation-only aliases keep archived rows readable without changing the
// motion ID or title already stored with submitted votes.
const ARCHIVE_MOTION_TITLES = Object.freeze({
  '2027-league-format': '2027 Keeper League Format',
});

export default function Votes() {
  const [leagueConfig, setLeagueConfig] = useState(null);
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    let active = true;
    const refreshConfig = () => fetch('/.netlify/functions/league-config', { cache: 'no-store' }).then((res) => res.ok ? res.json() : Promise.reject())
      .then((data) => { if (active) setLeagueConfig(data.config); }).catch(() => {});
    refreshConfig();
    const timer = setInterval(refreshConfig, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  const configuredMotion = leagueConfig?.currentMotion;
  const configuredMotionOpenAt = configuredMotion?.createdAt ? parseDateLocalIfDateOnly(configuredMotion.createdAt) : null;
  const configuredMotionDeadline = configuredMotionOpenAt
    ? new Date(configuredMotionOpenAt.getTime() + Number(configuredMotion.windowHours || 168) * 60 * 60 * 1000)
    : null;
  const hasActiveMotion = Boolean(configuredMotion?.id && configuredMotionDeadline && now < configuredMotionDeadline);
  const CURRENT_MOTION = hasActiveMotion ? configuredMotion : NO_ACTIVE_MOTION;
  const members = leagueConfig?.members || FALLBACK_MEMBERS;
  // Offseason vs In-season
  const isOffseason = now < seasonStart;
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const motionOpenAt = useMemo(() => parseDateLocalIfDateOnly(CURRENT_MOTION.createdAt), [CURRENT_MOTION.createdAt]);
  const motionDeadline = useMemo(
    () => new Date(motionOpenAt.getTime() + Number(CURRENT_MOTION.windowHours || 168) * 60 * 60 * 1000),
    [motionOpenAt, CURRENT_MOTION.windowHours]
  );
  // Motions must be opened no later than 3 days before season start, unless expedited
  const LATEST_MOTION_OPEN = useMemo(
    () => new Date(seasonStart.getTime() - 3 * 24 * 60 * 60 * 1000),
    []
  );
  const motionOpenAllowed = useMemo(
    () => hasActiveMotion && (CURRENT_MOTION.expedited === true || parseDateLocalIfDateOnly(CURRENT_MOTION.createdAt) <= LATEST_MOTION_OPEN),
    [hasActiveMotion, LATEST_MOTION_OPEN, CURRENT_MOTION.createdAt, CURRENT_MOTION.expedited]
  );
  const windowOpen = motionOpenAllowed && now >= motionOpenAt && now < motionDeadline;
  const remainingStr = useMemo(() => {
    const ms = motionDeadline.getTime() - now.getTime();
    if (ms <= 0) return '';
    const s = Math.floor(ms / 1000) % 60;
    const m = Math.floor(ms / (1000 * 60)) % 60;
    const h = Math.floor(ms / (1000 * 60 * 60)) % 24;
    const d = Math.floor(ms / (1000 * 60 * 60 * 24));
    const parts = [];
    if (d) parts.push(`${d}d`);
    if (d || h) parts.push(`${h}h`);
    parts.push(`${m}m`);
    parts.push(`${s}s`);
    return parts.join(' ');
  }, [motionDeadline, now]);

  // League members for the datalist
  const [leagueMembers, setLeagueMembers] = useState([]);
  useEffect(() => {
    setLeagueMembers(members);
  }, [members.join('|')]);
  useEffect(() => {
    if (!leagueMembers.length) return;
    if (!leagueMembers.includes(voterName)) {
      setVoterName('');
    }
  }, [leagueMembers]);

  // Persisted identity
  const [voterName, setVoterName] = useState(
    localStorage.getItem('fantasy:voterName') || ''
  );
  useEffect(() => {
    if (voterName) localStorage.setItem('fantasy:voterName', voterName);
  }, [voterName]);

  // Votes (archive)
  const [allVotes, setAllVotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const votesEtagRef = useRef(null);
  const votesInFlightRef = useRef(false);
  const votesInFlightPromiseRef = useRef(null);
  const [nextAllowedFetchAt, setNextAllowedFetchAt] = useState(0);

  const fetchVotes = async ({ force = false } = {}) => {
    if (votesInFlightRef.current) {
      // A manual refresh must not silently disappear behind the initial fetch.
      // Wait for that request, then issue the explicitly requested fresh read.
      if (force && votesInFlightPromiseRef.current) {
        await votesInFlightPromiseRef.current;
        return fetchVotes({ force: true });
      }
      return votesInFlightPromiseRef.current;
    }

    // Try cache first
    const cache = readVotesCache();
    const cacheFresh = cache && (Date.now() - cache.ts) <= CACHE_TTL_MS;

    if (!force && cacheFresh) {
      // Use fresh cache and skip network entirely
      setAllVotes(extractRows(cache.data));
      setLastUpdated(new Date(cache.ts));
      return;
    }

    // Rate-limit refreshes unless forced
    if (!force && Date.now() < nextAllowedFetchAt) {
      // Within throttle window, prefer cached data if we have it
      if (cache) {
        setAllVotes(extractRows(cache.data));
        setLastUpdated(new Date(cache.ts));
      }
      return;
    }

    // If offline, fall back to cache gracefully
    if (!isOnline()) {
      if (cache) {
        setAllVotes(extractRows(cache.data));
        setLastUpdated(new Date(cache.ts));
      } else {
        setError('Offline and no cached votes available.');
      }
      return;
    }

    votesInFlightRef.current = true;
    let finishInFlight;
    votesInFlightPromiseRef.current = new Promise((resolve) => { finishInFlight = resolve; });
    setError('');
    try {
      const headers = {};
      // Explicit refreshes request a full response instead of accepting a
      // potentially stale 304 from an intermediary cache.
      const etag = force ? null : ((cache && cache.etag) || votesEtagRef.current);
      if (etag) headers['If-None-Match'] = etag;

      const res = await http.get(VOTES_API, {
        headers: { ...headers, ...sheetOpsHeaders() },
        validateStatus: (s) => (s >= 200 && s < 300) || s === 304,
      });

      if (res.status === 304 && cache) {
        // Not modified — extend cache freshness
        writeVotesCache(cache.data, etag);
        setAllVotes(extractRows(cache.data));
        setLastUpdated(new Date());
        return;
      }

      const newEtag = res.headers?.etag || res.headers?.ETag || null;
      if (newEtag) votesEtagRef.current = newEtag;

      const data = extractRows(res.data);
      setAllVotes(data);
      setLastUpdated(new Date());
      writeVotesCache(data, newEtag);
      setNextAllowedFetchAt(Date.now() + MIN_REFRESH_INTERVAL_MS);
    } catch (err) {
      console.warn('SheetOps vote fetch failed; falling back to cache', err?.message || err);
      // On failure, try cache to avoid blank UI
      const cache2 = readVotesCache();
      if (cache2) {
        setAllVotes(extractRows(cache2.data));
        setLastUpdated(new Date(cache2.ts));
      } else {
        setError('Could not load votes.');
      }
    } finally {
      setLoading(false);
      votesInFlightRef.current = false;
      finishInFlight?.();
      votesInFlightPromiseRef.current = null;
    }
  };

  const refreshAll = async () => {
    try {
      setRefreshing(true);
      await fetchVotes({ force: true });
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    // Seed UI from cache immediately (no network)
    const cache = readVotesCache();
    if (cache) {
      const cachedRows = extractRows(cache.data);
      if (cachedRows.length) {
        setAllVotes(cachedRows);
        setLastUpdated(new Date(cache.ts));
        setLoading(false);
      }
    }
    // Revalidate only if cache is stale or missing
    const needsNetwork = !cache || (Date.now() - cache.ts) > CACHE_TTL_MS;
    fetchVotes({ force: needsNetwork });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Derived
  const visibleVotes = useMemo(() => {
    const deleted = new Set((leagueConfig?.deletedMotions || []).map((item) => `${item.id}__${item.seasonBucket}`));
    return allVotes.filter((vote) => !deleted.has(`${vote.motionId}__${vote.seasonBucket}`));
  }, [allVotes, leagueConfig?.deletedMotions]);
  const motionVotes = useMemo(
    () => visibleVotes.filter((v) => v.motionId === CURRENT_MOTION.id),
    [visibleVotes, CURRENT_MOTION.id]
  );

  const currentBucket = CURRENT_MOTION.seasonBucket || getSeasonBucket(now);
  const currentSeasonVotes = useMemo(
    () => motionVotes.filter((v) => `${v.seasonBucket}` === `${currentBucket}`),
    [motionVotes, currentBucket]
  );
  const nextSeasonVotes = useMemo(
    () => motionVotes.filter((v) => `${v.seasonBucket}` !== `${currentBucket}`),
    [motionVotes, currentBucket]
  );

  const hasVotedThisMotion = useMemo(() => {
    if (!voterName) return false;
    return motionVotes.some(
      (v) => normalize(v.voter) === normalize(voterName)
    );
  }, [motionVotes, voterName]);

  const myVoteRecord = useMemo(() => {
    if (!voterName) return null;
    return motionVotes.find((v) => normalize(v.voter) === normalize(voterName));
  }, [motionVotes, voterName]);

  const aggregate = (list) => {
    const total = list.length || 0;
    const yes = list.filter((v) => (v.choice || '').toLowerCase() === 'yes').length;
    const no = list.filter((v) => (v.choice || '').toLowerCase() === 'no').length;
    const abstain = list.filter((v) => (v.choice || '').toLowerCase() === 'abstain').length;
    return { total, yes, no, abstain };
  };

  const aCurrent = aggregate(currentSeasonVotes);
  const aNext = aggregate(nextSeasonVotes);


  // Archive: group by motion + season, show totals (not individual votes)
  const groupedResults = useMemo(() => {
    const map = new Map();
    for (const v of visibleVotes) {
      const key = `${v.motionId}__${v.seasonBucket}`;
      const existing = map.get(key) || {
        motionId: v.motionId,
        motionTitle: v.motionTitle || v.motionId,
        seasonBucket: v.seasonBucket,
        yes: 0,
        no: 0,
        abstain: 0,
        total: 0,
        lastTimestamp: null,
        openAt: null, // track when the motion was proposed/opened
        windowHours: Number(v.windowHours || (v.motionId === CURRENT_MOTION.id ? CURRENT_MOTION.windowHours : 72) || 72),
      };

      // Tally choices
      const choice = (v.choice || '').toLowerCase();
      if (choice === 'yes') existing.yes += 1;
      else if (choice === 'no') existing.no += 1;
      else existing.abstain += 1;
      existing.total += 1;

      // Track last activity
      const ts = new Date(v.timestamp);
      if (!existing.lastTimestamp || ts > existing.lastTimestamp) existing.lastTimestamp = ts;

      // Track motion open date (prefer sheet column `dateProposed`, fallback to CURRENT_MOTION or first timestamp)
      const rawOpen = v.dateProposed || (v.motionId === CURRENT_MOTION.id ? CURRENT_MOTION.createdAt : null) || v.timestamp;
      const openAt = parseDateLocalIfDateOnly(rawOpen);
      if (!existing.openAt || openAt < existing.openAt) existing.openAt = openAt;

      map.set(key, existing);
    }
    const arr = Array.from(map.values());
    arr.forEach((r) => {
      // Determine deadline from the motion's openAt
      const openAt = r.openAt ? new Date(r.openAt) : null;
      const windowMs = Number(r.windowHours || 72) * 60 * 60 * 1000;
      const deadline = openAt ? new Date(openAt.getTime() + windowMs) : null;
      r.deadline = deadline;

      const closed = deadline ? (new Date() >= deadline) : false;

      // Auto-decision: as soon as YES or NO reaches the threshold, lock the outcome
      if (r.yes >= AUTO_DECISIVE_VOTES) {
        r.outcome = 'Passed';
      } else if (r.no >= AUTO_DECISIVE_VOTES) {
        r.outcome = 'Failed';
      } else if (r.yes > r.no) {
        r.outcome = closed ? 'Passed' : 'Projected to Pass';
      } else if (r.no > r.yes) {
        r.outcome = closed ? 'Failed' : 'Projected to Fail';
      } else {
        r.outcome = closed ? 'Tie' : 'Too Close to Call';
      }
    });
    arr.sort((a, b) => (b.lastTimestamp?.getTime() || 0) - (a.lastTimestamp?.getTime() || 0));
    return arr;
  }, [visibleVotes, CURRENT_MOTION.id, CURRENT_MOTION.createdAt, CURRENT_MOTION.windowHours]);

  const groupedResultNotificationKey = useMemo(
    () => groupedResults
      .map((r) => `${r.motionId}-${r.seasonBucket}-${r.outcome}-${r.yes}-${r.no}-${r.abstain}-${r.total}`)
      .join('|'),
    [groupedResults]
  );

  // Notify Discord when a vote is definitively decided.
  // Only run this when there are grouped results; otherwise React re-renders can repeatedly hit Results.
  const sentRef = useRef(new Set());
  useEffect(() => {
    if (!groupedResults.length) return;

    (async () => {
      try {
        const res = await axios.get(RESULTS_API, { headers: sheetOpsHeaders() });
        const existing = new Set(extractRows(res.data).map(r => r.notifiedKey));
        const newDecisions = groupedResults.filter((r) => {
          const isDecided = (r.outcome === 'Passed' || r.outcome === 'Failed');
          const thresholdHit = r.yes >= AUTO_DECISIVE_VOTES || r.no >= AUTO_DECISIVE_VOTES;
          const windowClosed = r.deadline ? (new Date() >= new Date(r.deadline)) : false;
          const key = `${r.motionId}-${r.seasonBucket}-${r.outcome.toLowerCase()}`;
          return isDecided && (thresholdHit || windowClosed) && !existing.has(key) && !sentRef.current.has(key);
        });
        for (const r of newDecisions) {
          const key = `${r.motionId}-${r.seasonBucket}-${r.outcome.toLowerCase()}`;
          sentRef.current.add(key);
          await notifyDiscord(r);
        }
      } catch(e){ console.warn('notify read/write failed; continuing without persisted result notification', e?.message || e);}
    })();
  }, [groupedResultNotificationKey]);

  const [pendingChoice, setPendingChoice] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  // PIN state
  const [pinRecord, setPinRecord] = useState(null);
  const [pinMode, setPinMode] = useState('verify'); // 'verify' | 'set' | 'change'
  const [pinInput, setPinInput] = useState('');
  const [newPin, setNewPin] = useState('');
  const [newPinConfirm, setNewPinConfirm] = useState('');
  const [pinError, setPinError] = useState('');

  // Ref to hold per-voter ETags for PINs
  const pinsEtagMapRef = useRef({}); // { [voterName]: etag }

  // Fetch PIN record for selected voter
  useEffect(() => {
    setPinError('');
    setPinInput('');
    setNewPin('');
    setNewPinConfirm('');

    if (!voterName) {
      setPinRecord(null);
      setPinMode('verify');
      return;
    }

    // Try cached PIN first
    const cacheMap = readPinsCache();
    const cached = cacheMap[voterName];
    const cacheFresh = cached && (Date.now() - cached.ts) <= PINS_TTL_MS;

    if (cacheFresh) {
      setPinRecord(cached.rec);
      setPinMode(hasStoredPin(cached.rec) ? 'verify' : 'set');
      return; // avoid network call
    }

    // Otherwise, fetch with conditional ETag if available
    const headers = {};
    const etag = pinsEtagMapRef.current[voterName];
    if (etag) headers['If-None-Match'] = etag;

    http
      .get(`${getPinsUrl()}&voter=${encodeURIComponent(voterName)}`, {
        headers: { ...headers, ...sheetOpsHeaders() },
        validateStatus: (s) => (s >= 200 && s < 300) || s === 304,
      })
      .then((res) => {
        if (res.status === 304 && cached) {
          setPinRecord(cached.rec);
          setPinMode(hasStoredPin(cached.rec) ? 'verify' : 'set');
          return;
        }
        const pinRows = extractRows(res.data);
        const rec = pinRows.find((row) => normalize(row.voter || '') === normalize(voterName)) || pinRows[0] || null;
        const newEtag = res.headers?.etag || res.headers?.ETag || null;
        if (newEtag) pinsEtagMapRef.current[voterName] = newEtag;
        setPinRecord(rec);
        setPinMode(hasStoredPin(rec) ? 'verify' : 'set');
        upsertPinInCache(voterName, rec);
      })
      .catch((err) => {
        console.warn('SheetOps PIN fetch failed; falling back to cached PIN state', err?.message || err);
        // On error, prefer cached (even if stale) and default to set mode
        if (cached) {
          setPinRecord(cached.rec);
          setPinMode(hasStoredPin(cached.rec) ? 'verify' : 'set');
        } else {
          setPinRecord(null);
          setPinMode('set');
        }
      });
  }, [voterName]);

  const getPinHashFromRecord = (rec) => rec?.pinHash || rec?.pinhash || rec?.hash;
  const getSaltFromRecord = (rec) => rec?.salt || '';

  const verifyPinAgainstRecord = async (pin, rec) => {
    if (!rec) return false;
    const salt = getSaltFromRecord(rec);
    const expected = getPinHashFromRecord(rec);
    const computed = await saltedHash(pin, salt);
    return expected === computed;
  };

  const createOrUpdatePin = async (voter, pin) => {
    const salt = makeSalt(8);
    const pinHash = await saltedHash(pin, salt);
    // remove any existing row(s) for this voter, then create one
    try { await sheetOpsDeleteRows('Pins', { voter }); } catch (_) {}
    await sheetOpsAppend('Pins', { voter, salt, pinHash, updatedAt: new Date().toISOString() });
    setPinRecord({ voter, salt, pinHash });
    upsertPinInCache(voter, { voter, salt, pinHash, updatedAt: new Date().toISOString() });
    setPinMode('verify');
  };

  const changePin = async (currentPin, newPinValue) => {
    const ok = await verifyPinAgainstRecord(currentPin, pinRecord);
    if (!ok) throw new Error('Current PIN is incorrect.');
    await createOrUpdatePin(voterName, newPinValue);
  };

  const submitVote = async (e) => {
    e.preventDefault();
    if (!hasActiveMotion) { setError('This vote is no longer active.'); return; }
    if (!voterName || !pendingChoice) return;
    if (hasVotedThisMotion) return;
    if (!isOffseason) return; // hard lock in-season

    const payload = {
      motionId: CURRENT_MOTION.id,
      motionTitle: CURRENT_MOTION.title,
      voter: voterName,
      choice: pendingChoice, // 'Yes' | 'No' | 'Abstain'
      seasonBucket: CURRENT_MOTION.seasonBucket || getSeasonBucket(new Date()),
      timestamp: new Date().toISOString(),
      // Also store these simple metadata fields on each row
      propesedBy: CURRENT_MOTION.proposedBy,
      dateProposed: CURRENT_MOTION.createdAt,
      windowHours: Number(CURRENT_MOTION.windowHours || 168),
    };

    try {
      setIsSubmitting(true);
      // PIN enforcement
      setPinError('');
      if (pinRecord) {
        if (pinInput.length < 4) { setPinError('Enter your PIN'); return; }
        const ok = await verifyPinAgainstRecord(pinInput, pinRecord);
        if (!ok) { setPinError('Incorrect PIN'); return; }
      } else {
        if (newPin.length < 4 || newPin !== newPinConfirm) {
          setPinError('Create a PIN (min 4 characters) and confirm it.');
          return;
        }
        await createOrUpdatePin(voterName, newPin);
      }

      // Recheck the authoritative motion immediately before writing. This
      // blocks submissions from tabs that were left open when a vote was removed.
      const configResponse = await fetch('/.netlify/functions/league-config', { cache: 'no-store' });
      const freshConfig = configResponse.ok ? (await configResponse.json()).config : null;
      const wasDeleted = (freshConfig?.deletedMotions || []).some((item) => String(item.id) === String(CURRENT_MOTION.id) && String(item.seasonBucket) === String(payload.seasonBucket));
      if (!freshConfig || wasDeleted || String(freshConfig.currentMotion?.id || '') !== String(CURRENT_MOTION.id)) {
        setLeagueConfig(freshConfig || leagueConfig);
        setError('This vote was removed and can no longer accept ballots.');
        return;
      }

      await sheetOpsAppend('Votes', payload);
      setAllVotes((prev) => [...prev, payload]);
      // Update local votes cache to avoid extra refetch
      const updated = (readVotesCache()?.data || []).concat([payload]);
      writeVotesCache(updated, votesEtagRef.current);
      setLastUpdated(new Date());
      setPendingChoice('');
    } catch {
      setError('Could not submit your vote. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const removeMyVote = async (e) => {
    e.preventDefault();
    if (!myVoteRecord) return;
    try {
      setIsSubmitting(true);
      // PIN enforcement for removal
      setPinError('');
      if (!pinRecord) { setPinError('Set your PIN first to remove your vote.'); return; }
      if (pinInput.length < 4) { setPinError('Enter your PIN'); return; }
      const ok = await verifyPinAgainstRecord(pinInput, pinRecord);
      if (!ok) { setPinError('Incorrect PIN'); return; }

      await sheetOpsDeleteRows('Votes', {
        motionId: CURRENT_MOTION.id,
        voter: voterName,
      });
      // Optimistically update UI
      const updated = allVotes.filter(
        (v) =>
          !(
            v.motionId === CURRENT_MOTION.id &&
            normalize(v.voter) === normalize(voterName)
          )
      );
      setAllVotes(updated);
      writeVotesCache(updated, votesEtagRef.current);
      setLastUpdated(new Date());
    } finally {
      setIsSubmitting(false);
    }
  };

  // Nike Gameday style progress bar
  const Bar = ({ label, value, total }) => {
    const pct = total > 0 ? Math.round((value / total) * 100) : 0;
    return (
      <div className="mb-3">
        <div className="flex justify-between text-xs uppercase tracking-wide text-gray-300">
          <span>{label}</span>
          <span>
            {value} • {pct}%
          </span>
        </div>
        <div className="w-full h-3 bg-gray-800 rounded-full overflow-hidden border border-lime-400/40">
          <div className="h-full bg-lime-400" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  };

  return (
    <div className="bg-black text-white min-h-screen font-sans">
      <NavBar />

      <section className="px-6 py-16 md:py-20 max-w-7xl mx-auto bg-gradient-to-br from-black via-gray-900 to-black rounded-2xl shadow-2xl border border-lime-500">
        {/* Header */}
        <div className="text-center mb-10">
          <h1 className="text-5xl md:text-6xl font-extrabold uppercase tracking-wider mb-4 text-white drop-shadow-[0_0_20px_rgba(0,255,0,0.35)]">
            League Votes
          </h1>

          <div
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-full border text-sm font-semibold uppercase tracking-wide ${
              !hasActiveMotion
                ? 'bg-gray-500/10 border-gray-400 text-gray-300'
                : isOffseason
                ? 'bg-lime-500/10 border-lime-400 text-lime-300'
                : 'bg-red-500/10 border-red-400 text-red-300'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-current inline-block" />
            {!hasActiveMotion
              ? 'No Active Vote'
              : !isOffseason
              ? 'In-Season: Voting LOCKED (resumes offseason)'
              : !motionOpenAllowed
                ? 'Offseason: Motion Not Allowed (opened too close to kickoff)'
                : `Voting Open • Ends ${fmtDate(motionDeadline)}`}
          </div>
          <div className="text-xs text-gray-400 mt-2">
            Season start: {new Date(SEASON_START_ISO).toLocaleString()}
          </div>
          {DISCORD_INVITE_URL && (
            <div className="mt-4">
              <a
                href={DISCORD_INVITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-sm px-3 py-2 rounded-lg border border-indigo-400 text-indigo-300 hover:bg-indigo-400 hover:text-black transition"
                title="Join Discord to get vote result notifications"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" className="opacity-90">
                  <path d="M20.317 4.369A19.791 19.791 0 0016.558 3c-.197.35-.42.82-.574 1.2a18.4 18.4 0 00-7.968 0c-.154-.38-.377-.85-.574-1.2A19.789 19.789 0 003.683 4.37C1.803 7.216 1.156 9.96 1.33 12.662c2.1 1.567 4.137 2.52 6.106 3.145.47-.646.892-1.338 1.257-2.067a11.71 11.71 0 01-1.905-.902c.16-.118.315-.242.464-.37 3.692 1.74 7.69 1.74 11.383 0 .149.129.304.252.464.37-.611.345-1.253.64-1.905.902.365.729.787 1.421 1.257 2.067 1.97-.625 4.006-1.578 6.106-3.145.252-3.958-.68-6.67-2.74-8.293zM9.5 12.5c-.9 0-1.625-.9-1.625-2s.725-2 1.625-2 1.625.9 1.625 2-.725 2-1.625 2zm5 0c-.9 0-1.625-.9-1.625-2s.725-2 1.625-2 1.625.9 1.625 2-.725 2-1.625 2z" fill="currentColor"/>
                </svg>
                Get notified of results thru Discord
              </a>
            </div>
          )}
        </div>

        {/* Current Motion */}
        <div className="grid md:grid-cols-2 gap-10">
          <div className="bg-black/50 rounded-xl border border-lime-400/40 p-6 md:p-8 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-2xl md:text-3xl font-black uppercase tracking-wide text-lime-300">
                {CURRENT_MOTION.title}
              </h2>
              <span className="text-xs text-gray-400">
                Opened {fmtDate(motionOpenAt)} • Proposed by {CURRENT_MOTION.proposedBy}
              </span>
            </div>
            <p className="text-gray-200 mb-6 leading-relaxed">
              {CURRENT_MOTION.question}
            </p>

            {/* Motion-specific status banner */}
            <div className="mb-6">
              {!hasActiveMotion ? (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full border text-sm font-semibold uppercase tracking-wide bg-gray-500/10 border-gray-400 text-gray-300">
                  <span className="w-2 h-2 rounded-full bg-current inline-block" />
                  No active vote
                </div>
              ) : !motionOpenAllowed ? (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full border text-sm font-semibold uppercase tracking-wide bg-amber-500/10 border-amber-400 text-amber-300">
                  <span className="w-2 h-2 rounded-full bg-current inline-block" />
                  Not Allowed: Opened too close to kickoff (needs expedited)
                </div>
              ) : windowOpen ? (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full border text-sm font-semibold uppercase tracking-wide bg-lime-500/10 border-lime-400 text-lime-300">
                  <span className="w-2 h-2 rounded-full bg-current inline-block" />
                  Voting OPEN • Closes in {remainingStr}
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full border text-sm font-semibold uppercase tracking-wide bg-gray-500/10 border-gray-400 text-gray-300">
                  <span className="w-2 h-2 rounded-full bg-current inline-block" />
                  Voting CLOSED • Closed {fmtDate(motionDeadline)}
                </div>
              )}
            </div>

            <form onSubmit={submitVote} className="space-y-4">
              <div>
                <label className="block text-xs uppercase text-gray-400 mb-1">
                  Your Name
                </label>
                <select
                  value={voterName}
                  onChange={(e) => setVoterName(e.target.value)}
                  className="w-full bg-gray-900 text-white px-4 py-3 rounded-lg border border-gray-700 focus:outline-none focus:ring-2 focus:ring-lime-400"
                  required
                >
                  <option value="" disabled>-- Select your name --</option>
                  {leagueMembers.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-500 mt-1">
                  One person, one vote per motion. Use your league name.
                </p>
              </div>

              <div>
                <label className="block text-xs uppercase text-gray-400 mb-2">
                  Your Vote
                </label>
                <div className="flex flex-wrap gap-3">
                  {['Yes', 'No', 'Abstain'].map((opt) => (
                    <label
                      key={opt}
                      className={`cursor-pointer px-4 py-2 rounded-full border text-sm font-semibold tracking-wide ${
                        pendingChoice === opt
                          ? 'bg-lime-400 text-black border-lime-400'
                          : 'bg-gray-900 text-white border-gray-700 hover:border-lime-400/50'
                      }`}
                    >
                      <input
                        type="radio"
                        name="vote"
                        value={opt}
                        className="hidden"
                        onChange={() => setPendingChoice(opt)}
                      />
                      {CURRENT_MOTION.choiceLabels?.[opt] || opt}
                    </label>
                  ))}
                </div>
              </div>

              {/* PIN Security */}
              <div className="mt-2">
                <label className="block text-xs uppercase text-gray-400 mb-2">Security PIN</label>

                {pinMode === 'verify' && (
                  <div className="space-y-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="Enter your PIN"
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      className="w-full bg-gray-900 text-white px-4 py-3 rounded-lg border border-gray-700 focus:outline-none focus:ring-2 focus:ring-lime-400"
                    />
                    <button
                      type="button"
                      className="text-xs text-lime-300 underline"
                      onClick={() => { setPinMode('change'); setPinError(''); setPinInput(''); }}
                    >
                      Change PIN
                    </button>
                  </div>
                )}

                {pinMode === 'set' && (
                  <div className="space-y-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="Create a 4+ digit PIN"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      className="w-full bg-gray-900 text-white px-4 py-3 rounded-lg border border-gray-700 focus:outline-none focus:ring-2 focus:ring-lime-400"
                    />
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="Confirm PIN"
                      value={newPinConfirm}
                      onChange={(e) => setNewPinConfirm(e.target.value)}
                      className="w-full bg-gray-900 text-white px-4 py-3 rounded-lg border border-gray-700 focus:outline-none focus:ring-2 focus:ring-lime-400"
                    />
                  </div>
                )}

                {pinMode === 'change' && (
                  <div className="space-y-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="Current PIN"
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      className="w-full bg-gray-900 text-white px-4 py-3 rounded-lg border border-gray-700 focus:outline-none focus:ring-2 focus:ring-lime-400"
                    />
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="New PIN (4+ digits)"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      className="w-full bg-gray-900 text-white px-4 py-3 rounded-lg border border-gray-700 focus:outline-none focus:ring-2 focus:ring-lime-400"
                    />
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      placeholder="Confirm new PIN"
                      value={newPinConfirm}
                      onChange={(e) => setNewPinConfirm(e.target.value)}
                      className="w-full bg-gray-900 text-white px-4 py-3 rounded-lg border border-gray-700 focus:outline-none focus:ring-2 focus:ring-lime-400"
                    />
                    <div>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={async () => {
                          try {
                            setIsSubmitting(true);
                            setPinError('');
                            if (newPin.length < 4 || newPin !== newPinConfirm) {
                              setPinError('Enter matching new PINs (min 4).');
                            } else {
                              await changePin(pinInput, newPin);
                              setPinMode('verify');
                              setPinInput('');
                              setNewPin('');
                              setNewPinConfirm('');
                            }
                          } catch (e) {
                            setPinError(e.message || 'Could not change PIN.');
                          } finally {
                            setIsSubmitting(false);
                          }
                        }}
                        className="text-xs px-3 py-2 border border-lime-400 rounded-lg"
                      >
                        Update PIN
                      </button>
                      <button
                        type="button"
                        className="text-xs ml-3 underline text-gray-400"
                        onClick={() => { setPinMode('verify'); setPinError(''); setPinInput(''); setNewPin(''); setNewPinConfirm(''); }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {pinError && <div className="text-red-400 text-xs mt-2">{pinError}</div>}
                {pinMode === 'set' && !pinError && <div className="text-gray-400 text-xs mt-2">You’ll set your PIN on first vote.</div>}
              </div>

              {myVoteRecord && (
                <div className="text-xs text-gray-400">
                  You previously voted{' '}
                  <span className="text-lime-300 font-semibold">
                    {myVoteRecord.choice}
                  </span>{' '}
                  on {fmt(myVoteRecord.timestamp)} (for season{' '}
                  {myVoteRecord.seasonBucket}).
                </div>
              )}

              <button
                type="submit"
                disabled={
                  !voterName ||
                  !pendingChoice ||
                  isSubmitting ||
                  hasVotedThisMotion ||
                  !isOffseason ||
                  !motionOpenAllowed ||
                  !windowOpen
                }
                className={`w-full uppercase font-extrabold tracking-wider px-6 py-3 rounded-lg shadow-lg transition-all border-2 ${
                  !voterName ||
                  !pendingChoice ||
                  isSubmitting ||
                  hasVotedThisMotion ||
                  !isOffseason ||
                  !motionOpenAllowed ||
                  !windowOpen
                    ? 'bg-gray-800 text-gray-500 border-gray-700 cursor-not-allowed'
                    : 'bg-black text-lime-300 border-lime-400 hover:bg-lime-400 hover:text-black'
                }`}
              >
                {!isOffseason
                  ? 'Voting Locked (In-Season)'
                  : !motionOpenAllowed
                  ? 'Not Allowed (Too Close to Kickoff)'
                  : !windowOpen
                  ? 'Voting Closed'
                  : hasVotedThisMotion
                  ? 'Already Voted for This Motion'
                  : 'Submit Vote'}
              </button>

              {myVoteRecord && (
                <button
                  type="button"
                  onClick={removeMyVote}
                  disabled={isSubmitting || !windowOpen || !isOffseason || !motionOpenAllowed}
                  className={`w-full mt-2 uppercase font-extrabold tracking-wider px-6 py-3 rounded-lg shadow-lg transition-all border-2 ${
                    isSubmitting || !windowOpen || !isOffseason || !motionOpenAllowed
                      ? 'bg-gray-800 text-gray-500 border-gray-700 cursor-not-allowed'
                      : 'bg-black text-red-300 border-red-400 hover:bg-red-400 hover:text-black'
                  }`}
                >
                  Remove My Vote
                </button>
              )}

              {!isOffseason && (
                <p className="text-[11px] text-gray-500">
                  Voting is locked during the season. Proposed changes are decided in the
                  offseason and, if passed, apply next season.
                </p>
              )}
              {isOffseason && !motionOpenAllowed && (
                <p className="text-[11px] text-gray-500">
                  This motion was opened within the final 3 days before kickoff (cutoff {fmtDate(LATEST_MOTION_OPEN)}).
                  Voting requires an expedited override by the commissioner.
                </p>
              )}
              {isOffseason && !windowOpen && motionOpenAllowed && (
                <p className="text-[11px] text-gray-500">
                  Voting window closed. Results were locked on {fmtDate(motionDeadline)}.
                </p>
              )}

              {error && <div className="text-red-400 text-sm">{error}</div>}
            </form>
          </div>

          {/* Live Tally */}
          <div className="bg-black/50 rounded-xl border border-lime-400/40 p-6 md:p-8 shadow-xl">
            <h3 className="text-xl md:text-2xl font-black uppercase tracking-wide mb-2">
              Live Tally
            </h3>
            <div className="mb-3">
              <button
                type="button"
                onClick={refreshAll}
                disabled={refreshing}
                className="inline-flex items-center gap-2 text-xs px-3 py-2 rounded-lg border border-lime-400 text-lime-300 hover:bg-lime-400 hover:text-black transition disabled:opacity-50"
                title="Fetch the latest votes now"
              >
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
            <div className="text-xs text-gray-400 mb-4">
              Refresh fetches the live tally{lastUpdated ? ` • Updated ${fmt(lastUpdated)}` : ''}
            </div>

            <div className="mb-6">
              <div className="text-sm uppercase text-gray-300 mb-2">
                Target Season ({currentBucket})
              </div>
              <Bar label={CURRENT_MOTION.choiceLabels?.Yes || 'Yes'} value={aCurrent.yes} total={aCurrent.total} />
              <Bar label={CURRENT_MOTION.choiceLabels?.No || 'No'} value={aCurrent.no} total={aCurrent.total} />
              <Bar label={CURRENT_MOTION.choiceLabels?.Abstain || 'Abstain'} value={aCurrent.abstain} total={aCurrent.total} />
              <div className="text-xs text-gray-400 mt-1">
                Total votes: {aCurrent.total}
              </div>
            </div>

            {!isOffseason && (
              <div>
                <div className="text-sm uppercase text-gray-300 mb-2">
                  Queued for Next Season
                </div>
                <Bar label="Yes" value={aNext.yes} total={aNext.total} />
                <Bar label="No" value={aNext.no} total={aNext.total} />
                <Bar label="Abstain" value={aNext.abstain} total={aNext.total} />
                <div className="text-xs text-gray-400 mt-1">
                  Total votes: {aNext.total}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Archive */}
        <div className="mt-14">
          <h3 className="text-2xl md:text-3xl font-black uppercase tracking-wide mb-4 text-white">
            Vote Results Archive
          </h3>
          <p className="text-sm text-gray-400 mb-6">
            Season-by-season results per motion (totals only). Abstains are shown but not counted toward pass/fail (simple majority).
          </p>

          {loading ? (
            <div className="text-gray-400">Loading…</div>
          ) : groupedResults.length === 0 ? (
            <div className="text-gray-400">No votes yet.</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-lime-400/30 bg-black/40">
              <table className="min-w-[900px] w-full text-left font-mono">
                <thead>
                  <tr className="bg-lime-400/80 text-black uppercase text-xs">
                    <th className="px-3 py-2">Season</th>
                    <th className="px-3 py-2">Motion</th>
                    <th className="px-3 py-2">Yes</th>
                    <th className="px-3 py-2">No</th>
                    <th className="px-3 py-2">Abstain</th>
                    <th className="px-3 py-2">Total</th>
                    <th className="px-3 py-2">Outcome</th>
                    <th className="px-3 py-2">Last Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedResults.map((r) => (
                    <tr
                      key={`${r.motionId}-${r.seasonBucket}`}
                      className="even:bg-gray-800/40 hover:bg-lime-300/10 transition-colors"
                    >
                      <td className="px-3 py-2">{r.seasonBucket}</td>
                      <td className="px-3 py-2">{ARCHIVE_MOTION_TITLES[r.motionId] || r.motionTitle}</td>
                      <td className="px-3 py-2 text-lime-300">{r.yes}</td>
                      <td className="px-3 py-2 text-red-400">{r.no}</td>
                      <td className="px-3 py-2 text-gray-300">{r.abstain}</td>
                      <td className="px-3 py-2">{r.total}</td>
                      <td className={`px-3 py-2 ${
  r.outcome === 'Passed' ? 'text-lime-300' :
  r.outcome === 'Failed' ? 'text-red-400' :
  r.outcome === 'Tie' ? 'text-gray-300' :
  'text-yellow-300'
}`}>{r.outcome}</td>
                      <td className="px-3 py-2 whitespace-nowrap text-gray-200">{r.lastTimestamp ? fmt(r.lastTimestamp) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      
      <Footer />
    </div>
  );
}
