import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Code2, DollarSign, GripVertical, KeyRound, ListRestart, LogOut, Pencil, RotateCcw, ShieldCheck, Vote } from 'lucide-react';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';

const TIME_ZONES = [
  ['America/Los_Angeles', 'Pacific Time (PT)'], ['America/Denver', 'Mountain Time (MT)'],
  ['America/Chicago', 'Central Time (CT)'], ['America/New_York', 'Eastern Time (ET)'],
  ['America/Anchorage', 'Alaska Time'], ['Pacific/Honolulu', 'Hawaii Time'], ['UTC', 'UTC'],
];
const zonedInputValue = (value, timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone, hour12: false, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(value)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
};
const minutesToTime = (value) => {
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) return '08:00';
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
const timeToMinutes = (value) => {
  const [hours, minutes] = String(value || '').split(':').map(Number);
  return (hours * 60) + minutes;
};
const upcomingLeagueSeason = (now = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric',
  }).formatToParts(now).map((part) => [part.type, part.value]));
  const year = Number(parts.year);
  return Number(parts.month) >= 9 ? year + 1 : year;
};
const motionIsActive = (motion, now = new Date()) => {
  if (!motion?.id || !motion.createdAt) return false;
  const openedAt = new Date(motion.createdAt);
  const deadline = new Date(openedAt.getTime() + Number(motion.windowHours || 168) * 60 * 60 * 1000);
  return Number.isFinite(deadline.getTime()) && now < deadline;
};
const normalizeDraftCommand = (value) => String(value || '').trim().toLowerCase();

const api = async (payload) => {
  const response = await fetch('/.netlify/functions/commissioner-admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 404) throw new Error('Commissioner service was not found. Deploy the latest Netlify build, or run locally with Netlify Dev instead of plain Vite.');
  if (!response.ok) throw new Error(data.error || `Commissioner request failed (${response.status})`);
  return data;
};
const SECTION_IDS = { 'Publish a new vote': 'vote-settings', 'Delete active vote': 'delete-vote-settings', 'Draft order': 'draft-order-settings', 'Draft rounds': 'draft-rounds-settings', 'Draft clock': 'draft-clock-settings', 'Draft date & time': 'draft-settings', 'Edit a draft pick': 'draft-pick-settings', 'Reset draft from a pick': 'draft-reset-settings', 'Rename a member': 'member-settings', 'Manage prize pot': 'prizepot-settings', 'Reset a member PIN': 'pin-settings', 'Assign commissioner': 'commissioner-settings' };
const Card = ({ icon: Icon, title, children }) => <section id={SECTION_IDS[title]} className="commissioner-section scroll-mt-6 rounded-2xl border border-white/10 bg-zinc-950/85 p-5 shadow-2xl transition-all duration-500 sm:p-7"><div className="mb-5 flex items-center gap-3"><span className="rounded-xl bg-lime-400/10 p-2 text-lime-300"><Icon size={22} /></span><h2 className="text-xl font-black uppercase tracking-wide">{title}</h2></div>{children}</section>;
const Input = (props) => <input {...props} className={`w-full rounded-xl border border-white/15 bg-black px-4 py-3 text-white outline-none transition focus:border-lime-400 ${props.className || ''}`} />;
const Label = ({ children }) => <label className="mb-1.5 block text-xs font-bold uppercase tracking-widest text-zinc-400">{children}</label>;
const Button = ({ children, danger = false, ...props }) => <button {...props} className={`rounded-xl px-5 py-3 font-black uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-40 ${danger ? 'bg-red-500 text-white hover:bg-red-400' : 'bg-lime-400 text-black hover:bg-lime-300'} ${props.className || ''}`}>{children}</button>;

export default function CommissionerAdmin() {
  const [pin, setPin] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [authMode, setAuthMode] = useState('commissioner');
  const [adminName, setAdminName] = useState('');
  const [config, setConfig] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [voteForm, setVoteForm] = useState({ title: '', question: '', proposedBy: 'Kevin', seasonBucket: '2027', windowDays: 7, yesLabel: 'Yes', noLabel: 'No' });
  const [votePublishConfirm, setVotePublishConfirm] = useState(false);
  const [voteDeleteConfirm, setVoteDeleteConfirm] = useState(false);
  const [draftStart, setDraftStart] = useState('');
  const [draftTimeZone, setDraftTimeZone] = useState('America/Los_Angeles');
  const [rename, setRename] = useState({ oldName: '', newName: '' });
  const [resetMember, setResetMember] = useState('');
  const [resetConfirm, setResetConfirm] = useState(false);
  const [duesPaid, setDuesPaid] = useState([]);
  const [duesSeason, setDuesSeason] = useState('2026');
  const [venmoHandle, setVenmoHandle] = useState('reny-carr');
  const [duesResetConfirm, setDuesResetConfirm] = useState(false);
  const [paymentsDirty, setPaymentsDirty] = useState(false);
  const [venmoDirty, setVenmoDirty] = useState(false);
  const [prizeDistribution, setPrizeDistribution] = useState({ season: String(upcomingLeagueSeason()), firstPlace: 60, secondPlace: 25, thirdPlace: 15 });
  const [prizeDistributionDirty, setPrizeDistributionDirty] = useState(false);
  const [commissionerName, setCommissionerName] = useState('Kevin');
  const [commissionerConfirm, setCommissionerConfirm] = useState(false);
  const [draftOrder, setDraftOrder] = useState([]);
  const [draftOrderConfirm, setDraftOrderConfirm] = useState(false);
  const [draftOrderDirty, setDraftOrderDirty] = useState(false);
  const [draggedDraftMember, setDraggedDraftMember] = useState('');
  const [pickWindowHours, setPickWindowHours] = useState(12);
  const [draftActiveStart, setDraftActiveStart] = useState('08:00');
  const [draftActiveEnd, setDraftActiveEnd] = useState('23:00');
  const [draftRounds, setDraftRounds] = useState(3);
  const [draftRoundsDirty, setDraftRoundsDirty] = useState(false);
  const [draftPick, setDraftPick] = useState({ team: '', round: '1', pick: '' });
  const [draftPickConfirm, setDraftPickConfirm] = useState(false);
  const [draftResetPick, setDraftResetPick] = useState('1');
  const [draftResetConfirm, setDraftResetConfirm] = useState(false);
  const [activeTab, setActiveTab] = useState('members');
  const [configUnavailable, setConfigUnavailable] = useState(false);
  const members = config?.members || [];
  useEffect(() => {
    fetch('/.netlify/functions/league-config')
      .then((response) => response.ok ? response.json() : Promise.reject())
      .then(({ config: publicConfig }) => setCommissionerName(String(publicConfig?.commissionerName || 'Kevin')))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!config) return;
    if (!paymentsDirty) {
      setDuesPaid(Array.isArray(config.paidMembers) ? config.paidMembers : []);
      setDuesSeason(String(config.duesSeason || new Date().getFullYear()));
    }
    if (!venmoDirty) setVenmoHandle(String(config.venmoHandle || 'reny-carr'));
    setCommissionerName(String(config.commissionerName || 'Kevin'));
    setCommissionerConfirm(false);
    setDraftOrder(config.draftOrder?.length ? config.draftOrder : config.members || []);
    setDraftOrderConfirm(false);
    setDraftOrderDirty(false);
    setPickWindowHours(Number(config.pickWindowHours || 12));
    setDraftActiveStart(minutesToTime(config.draftActiveStartMinutes ?? 8 * 60));
    setDraftActiveEnd(minutesToTime(config.draftActiveEndMinutes ?? 23 * 60));
    if (!draftRoundsDirty) setDraftRounds(Number(config.draftRounds || 3));
    setDraftPick((current) => ({ ...current, team: current.team || config.draftOrder?.[0] || config.members?.[0] || '' }));
    const savedDistribution = config.prizeDistribution || {};
    if (!prizeDistributionDirty) {
      setPrizeDistribution({
        season: String(upcomingLeagueSeason()),
        firstPlace: Number(savedDistribution.firstPlace ?? 60),
        secondPlace: Number(savedDistribution.secondPlace ?? 25),
        thirdPlace: Number(savedDistribution.thirdPlace ?? 15),
      });
    }
    setDuesResetConfirm(false);
    setVoteDeleteConfirm(false);
  }, [config]);
  const localDraftStart = useMemo(() => {
    if (!config?.draftStart) return '';
    return zonedInputValue(config.draftStart, draftTimeZone);
  }, [config?.draftStart, draftTimeZone]);
  const draftPickNumber = Math.max(1, ((Number(draftPick.round) - 1) * Math.max(1, draftOrder.length)) + Math.max(0, draftOrder.indexOf(draftPick.team)) + 1);
  const draftResetPreview = useMemo(() => {
    const number = Number(draftResetPick);
    if (!Number.isInteger(number) || number < 1 || !draftOrder.length) return null;
    return { round: Math.ceil(number / draftOrder.length), team: draftOrder[(number - 1) % draftOrder.length] };
  }, [draftResetPick, draftOrder]);

  const run = async (payload, onSuccess) => {
    setBusy(true); setError(''); setNotice('');
    try { const data = await api({ ...payload, pin, authMode }); if (data.config) setConfig(data.config); if (data.adminName) setAdminName(data.adminName); setConfigUnavailable(Boolean(data.configUnavailable)); setNotice(data.message || 'Saved'); onSuccess?.(data); }
    catch (err) { setError(err.message); if (/PIN/i.test(err.message)) setAuthenticated(false); }
    finally { setBusy(false); }
  };
  const moveDraftMember = (fromIndex, toIndex) => {
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    setDraftOrder((current) => {
      const next = [...current];
      const [member] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, member);
      return next;
    });
    setDraftOrderDirty(true);
    setDraftOrderConfirm(false);
  };
  const signIn = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const data = await api({ action: 'status', pin, authMode }); const roster = data.config.members || []; const proposer = roster.includes(data.adminName) ? data.adminName : (roster.includes('Kevin') ? 'Kevin' : roster[0] || ''); setConfig(data.config); setAdminName(data.adminName); setConfigUnavailable(Boolean(data.configUnavailable)); setVoteForm((form) => ({ ...form, proposedBy: proposer })); setDraftTimeZone(data.config.draftTimeZone || 'America/Los_Angeles'); setAuthenticated(true); setRename({ oldName: roster[0] || '', newName: '' }); setResetMember(roster[0] || ''); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  if (!authenticated) return <div className="relative min-h-screen bg-black text-white"><NavBar /><main className="mx-auto max-w-md px-6 py-24"><div className="rounded-3xl border border-lime-400/25 bg-zinc-950 p-8 shadow-[0_0_80px_rgba(163,230,53,.08)]"><ShieldCheck className="mb-5 text-lime-400" size={42} /><p className="mb-2 text-xs font-black uppercase tracking-[.3em] text-lime-400">{authMode === 'developer' ? 'Developer access' : 'Restricted access'}</p><h1 className="mb-3 text-3xl font-black">{authMode === 'developer' ? 'Developer Admin' : 'Commissioner Admin'}</h1><p className="mb-7 text-zinc-400">Sign in with {authMode === 'developer' ? 'Reny’s developer PIN' : `${commissionerName}’s commissioner PIN`}. The PIN is verified securely and is never stored in this browser.</p><form onSubmit={signIn}><Label>{authMode === 'developer' ? 'Reny’s PIN' : `${commissionerName}’s PIN`}</Label><Input type="password" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} required /><Button disabled={busy || !pin} className="mt-4 w-full">{busy ? 'Verifying…' : `Unlock ${authMode === 'developer' ? 'Developer' : 'Commissioner'} Access`}</Button></form>{error && <p className="mt-4 text-sm text-red-400">{error}</p>}</div></main><button type="button" onClick={() => { setAuthMode((mode) => mode === 'developer' ? 'commissioner' : 'developer'); setPin(''); setError(''); }} className="fixed bottom-5 right-5 flex items-center gap-2 rounded-full border border-white/10 bg-zinc-950/90 px-4 py-2 text-xs font-semibold text-zinc-400 shadow-xl backdrop-blur transition hover:border-lime-400/40 hover:text-lime-300"><Code2 size={15} />{authMode === 'developer' ? 'Commissioner access' : 'Developer access'}</button><Footer /></div>;

  return <div className="min-h-screen bg-black text-white"><NavBar /><main className="mx-auto max-w-6xl px-5 py-16 sm:px-8"><header className="mb-10 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"><div><p className="mb-4 inline-flex rounded-full border border-lime-400/30 bg-lime-400/10 px-5 py-2 text-lg font-black tracking-wide text-lime-300 shadow-[0_0_32px_rgba(163,230,53,.12)] sm:text-xl">Welcome, {adminName || (authMode === 'developer' ? 'Reny' : 'Kevin')}.</p><h1 className="text-4xl font-black uppercase sm:text-6xl">{authMode === 'developer' ? 'Developer Admin HQ' : 'Commissioner HQ'}</h1><p className="mt-3 max-w-2xl text-zinc-400">Manage league operations. Changes take effect on the live Draft and Votes pages.</p></div><button onClick={() => { setAuthenticated(false); setPin(''); setConfig(null); setAdminName(''); }} className="flex items-center gap-2 self-start rounded-xl border border-white/15 px-4 py-2 text-sm text-zinc-300 hover:border-white/30"><LogOut size={16} /> Lock admin</button></header>
    <nav aria-label="Admin areas" className="mb-6 rounded-2xl border border-lime-400/20 bg-lime-400/[.06] p-3 sm:p-4"><div className="flex gap-2 overflow-x-auto pb-1">{[
      ['members', 'Members', 'Names and PINs'],
      ['votes', 'Votes', 'Create motions'],
      ['draft', 'Draft', 'Order, clock, and schedule'],
      ...(authMode === 'developer' ? [['commissioner', 'Commissioner', 'Developer-only leadership']] : []),
      ['prizepot', 'Prize Pot', 'Payouts, payments, and Venmo'],
    ].map(([id, label, description]) => <button key={id} type="button" onClick={() => { setActiveTab(id); setNotice(''); setError(''); }} aria-current={activeTab === id ? 'page' : undefined} className={`min-w-[145px] flex-1 rounded-xl border px-4 py-3 text-left transition ${activeTab === id ? 'border-lime-400 bg-lime-400 text-black shadow-[0_0_28px_rgba(163,230,53,.16)]' : 'border-white/10 bg-black/60 text-white hover:border-lime-400/50 hover:bg-lime-400/10'}`}><span className="block text-sm font-black uppercase tracking-wide">{label}</span><span className={`mt-1 block text-xs ${activeTab === id ? 'text-black/65' : 'text-zinc-500'}`}>{description}</span></button>)}</div></nav>
    {configUnavailable && <div className="mb-6 flex gap-3 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100"><AlertTriangle className="shrink-0 text-amber-300" size={20} /><span><strong>Temporary read-only mode:</strong> Developer access is unlocked, but league settings could not be loaded. Editing remains blocked until SheetOps reconnects.</span></div>}
    {(notice || error) && <div className={`mb-6 rounded-xl border px-4 py-3 text-sm ${error ? 'border-red-500/40 bg-red-500/10 text-red-300' : 'border-lime-400/30 bg-lime-400/10 text-lime-200'}`}>{error || notice}</div>}
    <fieldset disabled={configUnavailable} className={`grid min-w-0 gap-6 border-0 p-0 ${configUnavailable ? 'opacity-70' : ''} ${activeTab === 'members' ? 'lg:grid-cols-2' : 'grid-cols-1'}`}>
      {activeTab === 'votes' && <Card icon={Vote} title="Publish a new vote"><div className="mb-5 flex gap-3 rounded-xl border border-amber-400/35 bg-amber-400/10 p-4 text-sm text-amber-100"><AlertTriangle className="shrink-0 text-amber-300" size={20} /><div><strong>Review carefully before publishing.</strong><p className="mt-1 text-amber-100/80">A published vote cannot be edited. If it is seriously wrong, use the permanent withdrawal option below.</p></div></div><p className="mb-5 text-sm text-zinc-400">Publishing replaces the active motion. Existing votes remain in the archive. The header and full explanation below are shown directly to league voters.</p><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ action: 'saveVote', ...voteForm, confirmedImmutable: votePublishConfirm }, () => { setVoteForm((v) => ({ ...v, title: '', question: '' })); setVotePublishConfirm(false); }); }}><div><Label>Main vote header</Label><Input value={voteForm.title} onChange={(e) => { setVoteForm({ ...voteForm, title: e.target.value }); setVotePublishConfirm(false); }} placeholder="Example: 2028 Keeper League Format" required /><p className="mt-1.5 text-xs text-zinc-500">A short, recognizable title displayed at the top of the vote and in the results archive.</p></div><div><Label>Description, question & clarifying notes</Label><textarea className="min-h-32 w-full rounded-xl border border-white/15 bg-black px-4 py-3 outline-none focus:border-lime-400" value={voteForm.question} onChange={(e) => { setVoteForm({ ...voteForm, question: e.target.value }); setVotePublishConfirm(false); }} placeholder="Clearly state what members are deciding. Include any rules, context, or follow-up steps needed to understand the vote." required /><p className="mt-1.5 text-xs text-zinc-500">This is the complete voter-facing explanation. Clearly word the question and add notes that clarify the vote’s intent, as this cannot be edited.</p></div><div className="grid grid-cols-2 gap-3"><div><Label>Proposed by</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={voteForm.proposedBy} onChange={(e) => { setVoteForm({ ...voteForm, proposedBy: e.target.value }); setVotePublishConfirm(false); }} required>{members.map((name) => <option key={name} value={name}>{name}</option>)}</select></div><div><Label>Season</Label><Input value={voteForm.seasonBucket} onChange={(e) => { setVoteForm({ ...voteForm, seasonBucket: e.target.value }); setVotePublishConfirm(false); }} required /></div><div><Label>Open for (days)</Label><Input type="number" min="1" max="90" step="1" value={voteForm.windowDays} onChange={(e) => { setVoteForm({ ...voteForm, windowDays: e.target.value }); setVotePublishConfirm(false); }} required /></div><div><Label>Yes label</Label><Input value={voteForm.yesLabel} onChange={(e) => { setVoteForm({ ...voteForm, yesLabel: e.target.value }); setVotePublishConfirm(false); }} /></div><div><Label>No label</Label><Input value={voteForm.noLabel} onChange={(e) => { setVoteForm({ ...voteForm, noLabel: e.target.value }); setVotePublishConfirm(false); }} /></div></div><label className="flex cursor-pointer items-start gap-3 rounded-xl border border-amber-400/25 bg-black p-4 text-sm text-amber-100"><input type="checkbox" className="mt-1 accent-amber-400" checked={votePublishConfirm} onChange={(e) => setVotePublishConfirm(e.target.checked)} /><span>I reviewed the complete vote and understand it cannot be edited after publication.</span></label><Button disabled={busy || !votePublishConfirm}>Publish vote</Button></form></Card>}
      {activeTab === 'votes' && <Card icon={AlertTriangle} title="Delete active vote">
        {motionIsActive(config?.currentMotion) ? <>
          <div className="mb-5 rounded-xl border border-red-500/35 bg-red-500/10 p-4 text-sm text-red-100"><strong>This permanently withdraws the vote.</strong><p className="mt-2 text-red-100/80">It will disappear from the voting page and archive, existing ballots will be deleted or invalidated, new submissions and result notifications will be blocked, and the league will be notified on Discord.</p></div>
          <div className="mb-5 rounded-xl border border-white/10 bg-black p-4"><p className="text-xs font-bold uppercase tracking-widest text-zinc-500">Active vote</p><p className="mt-1 font-black text-white">{config.currentMotion.title}</p><p className="mt-2 text-sm text-zinc-400">{config.currentMotion.question}</p></div>
          <label className="mb-4 flex cursor-pointer items-start gap-3 text-sm text-red-200"><input type="checkbox" className="mt-1 accent-red-500" checked={voteDeleteConfirm} onChange={(event) => setVoteDeleteConfirm(event.target.checked)} /><span>I understand this cannot be undone and want to delete this vote and cancel all of its ballots and notifications.</span></label>
          <Button danger disabled={busy || !voteDeleteConfirm} onClick={() => run({ action: 'deleteActiveVote', motionId: config.currentMotion.id, confirmedDelete: voteDeleteConfirm }, () => setVoteDeleteConfirm(false))}>{busy ? 'Deleting…' : 'Delete active vote'}</Button>
        </> : <div className="rounded-xl border border-white/10 bg-black/60 p-5"><p className="font-bold text-zinc-200">There are no active votes.</p><p className="mt-2 text-sm text-zinc-500">When a vote is active, this section allows the commissioner to permanently withdraw it, cancel its ballots and result notifications, and notify the league on Discord.</p><Button danger disabled className="mt-4">Delete active vote</Button></div>}
      </Card>}
      {activeTab === 'prizepot' && <Card icon={DollarSign} title="Manage prize pot">
        <div className="mb-7 rounded-xl border border-lime-400/25 bg-lime-400/[.06] p-5"><div className="mb-4 flex items-start justify-between gap-4"><div><h3 className="font-black uppercase tracking-wide text-white">{prizeDistribution.season} payout distribution</h3><p className="mt-1 text-sm text-zinc-400">Set each place’s percentage of the final eligible prize pot. This is locked to the upcoming season; ongoing and previous seasons cannot be changed.</p></div><span className="rounded-full border border-lime-400/30 px-3 py-1 text-xs font-bold text-lime-300">Upcoming season only</span></div><div className="grid gap-3 sm:grid-cols-3">{[['firstPlace', '1st Place'], ['secondPlace', '2nd Place'], ['thirdPlace', '3rd Place']].map(([key, label]) => <div key={key}><Label>{label}</Label><div className="relative"><Input type="number" min="0" max="100" step="0.1" value={prizeDistribution[key]} onChange={(event) => { setPrizeDistribution((current) => ({ ...current, [key]: event.target.value })); setPrizeDistributionDirty(true); }} className="pr-9" /><span className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-500">%</span></div></div>)}</div><p className={`mt-3 text-sm font-bold ${Math.abs(Number(prizeDistribution.firstPlace) + Number(prizeDistribution.secondPlace) + Number(prizeDistribution.thirdPlace) - 100) < 0.001 ? 'text-lime-300' : 'text-red-300'}`}>Total: {(Number(prizeDistribution.firstPlace) + Number(prizeDistribution.secondPlace) + Number(prizeDistribution.thirdPlace)).toFixed(1)}% — must equal 100%</p><Button className="mt-4" disabled={busy || !prizeDistributionDirty || Math.abs(Number(prizeDistribution.firstPlace) + Number(prizeDistribution.secondPlace) + Number(prizeDistribution.thirdPlace) - 100) >= 0.001} onClick={() => run({ action: 'savePrizeDistribution', ...prizeDistribution }, () => setPrizeDistributionDirty(false))}>{busy ? 'Saving…' : 'Save Prize Distribution'}</Button></div>
        <div className="mb-7 rounded-xl border border-white/10 bg-black/50 p-5"><h3 className="mb-1 font-black uppercase tracking-wide text-white">Venmo account</h3><p className="mb-4 text-sm text-zinc-400">All dues payment links will point to this account.</p><div className="relative max-w-md"><span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500">@</span><Input className="pl-8" value={venmoHandle.replace(/^@/, '')} onChange={(e) => { setVenmoHandle(e.target.value.replace(/^@/, '')); setVenmoDirty(true); }} placeholder="username" /></div><Button disabled={busy || !venmoDirty} className="mt-4" onClick={() => run({ action: 'saveVenmo', venmoHandle }, () => setVenmoDirty(false))}>{busy ? 'Saving…' : 'Save Venmo Account'}</Button></div>
        <div className="mb-5"><h3 className="mb-1 font-black uppercase tracking-wide text-white">Payment checklist</h3><p className="mb-4 text-sm text-zinc-400">Check off paid managers, review the complete list, then explicitly save before anything appears on the public prize page.</p><div className="max-w-xs"><Label>Dues season</Label><Input type="number" min="2026" max="2100" step="1" value={duesSeason} onChange={(e) => { setDuesSeason(e.target.value); setPaymentsDirty(true); }} /></div></div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {members.map((name) => <label key={name} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${duesPaid.includes(name) ? 'border-green-500/40 bg-green-500/10 text-green-200' : 'border-white/10 bg-black text-zinc-400'}`}><input type="checkbox" className="accent-lime-400" checked={duesPaid.includes(name)} onChange={() => { setDuesPaid((paid) => paid.includes(name) ? paid.filter((member) => member !== name) : [...paid, name]); setPaymentsDirty(true); }} />{name}</label>)}
        </div>
        <p className="mt-3 text-xs text-zinc-500">{duesPaid.length} of {members.length} marked paid. Unsaved edits do not affect the public page.</p>
        <div className="mt-6 rounded-xl border border-red-500/30 bg-red-500/10 p-4"><div className="flex gap-3 text-sm text-red-200"><AlertTriangle className="shrink-0" size={20} /><span><strong>New-season reset:</strong> publishing a cleared checklist replaces the currently displayed payment statuses. Treat this as permanent.</span></div><label className="mt-3 flex cursor-pointer items-start gap-2 text-xs text-red-200"><input type="checkbox" className="mt-0.5 accent-red-500" checked={duesResetConfirm} onChange={(e) => setDuesResetConfirm(e.target.checked)} />I understand and want to prepare everyone as not yet paid.</label><button type="button" disabled={!duesResetConfirm} onClick={() => { setDuesPaid([]); setPaymentsDirty(true); setDuesResetConfirm(false); }} className="mt-3 rounded-lg border border-red-500/50 px-3 py-2 text-xs font-bold uppercase text-red-300 transition hover:bg-red-500/10 disabled:opacity-40">Reset checklist to unpaid</button></div>
        <Button disabled={busy || !paymentsDirty} className="mt-5 w-full" onClick={() => run({ action: 'saveDuesPayments', duesSeason, paidMembers: duesPaid }, () => setPaymentsDirty(false))}>{busy ? 'Saving…' : 'Save Payment Checklist'}</Button>
      </Card>}
      {activeTab === 'members' && <Card icon={Pencil} title="Rename a member"><p className="mb-5 text-sm text-zinc-400">Updates the draft board, voting roster, and the member’s PIN identity. Historical vote records remain unchanged.</p><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ action: 'renameMember', ...rename }, () => setRename({ oldName: '', newName: '' })); }}><div><Label>Current name</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={rename.oldName} onChange={(e) => setRename({ ...rename, oldName: e.target.value })}>{members.map((name) => <option key={name}>{name}</option>)}</select></div><div><Label>New name</Label><Input value={rename.newName} onChange={(e) => setRename({ ...rename, newName: e.target.value })} required /></div><Button disabled={busy}>Rename member</Button></form></Card>}
      {activeTab === 'members' && <Card icon={KeyRound} title="Reset a member PIN"><div className="mb-5 flex gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200"><AlertTriangle className="shrink-0" size={20} /><span>This permanently invalidates the current PIN. The member must create a new one before voting or drafting.</span></div><Label>Member</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={resetMember} onChange={(e) => { setResetMember(e.target.value); setResetConfirm(false); }}>{members.map((name) => <option key={name}>{name}</option>)}</select><label className="my-4 flex cursor-pointer items-start gap-3 text-sm text-zinc-300"><input type="checkbox" className="mt-1 accent-red-500" checked={resetConfirm} onChange={(e) => setResetConfirm(e.target.checked)} /><span>I understand this permanently deletes {resetMember || 'this member'}’s current PIN credentials.</span></label><Button danger disabled={busy || !resetMember || !resetConfirm} onClick={() => run({ action: 'resetPin', member: resetMember }, () => setResetConfirm(false))}>Permanently reset PIN</Button></Card>}
      {activeTab === 'draft' && <div className="grid gap-6 lg:grid-cols-2 lg:items-start"><Card icon={GripVertical} title="Draft order">
        {new Date(config?.draftStart).getTime() > Date.now() ? <p className="mb-5 text-sm text-zinc-400">Drag managers into the fixed order that will repeat in every round. Arrow controls provide the same option on touch devices.</p> : <div className="mb-5 flex gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200"><AlertTriangle className="shrink-0" size={20} /><span>This order is locked because the scheduled draft has already begun or passed. Set the next season’s future draft date before creating its order.</span></div>}
        <ol className="space-y-2">
          {draftOrder.map((name, index) => <li key={name} draggable={new Date(config?.draftStart).getTime() > Date.now()} onDragStart={() => setDraggedDraftMember(name)} onDragOver={(event) => event.preventDefault()} onDrop={() => { moveDraftMember(draftOrder.indexOf(draggedDraftMember), index); setDraggedDraftMember(''); }} className={`flex items-center gap-3 rounded-xl border border-white/10 bg-black px-3 py-3 ${new Date(config?.draftStart).getTime() > Date.now() ? 'cursor-grab active:cursor-grabbing' : 'opacity-60'}`}><GripVertical size={18} className="text-zinc-500" /><span className="w-7 font-mono font-bold text-lime-400">{String(index + 1).padStart(2, '0')}</span><span className="flex-1 font-bold">{name}</span><button type="button" aria-label={`Move ${name} up`} disabled={index === 0 || !(new Date(config?.draftStart).getTime() > Date.now())} onClick={() => moveDraftMember(index, index - 1)} className="rounded border border-white/10 px-2 py-1 text-zinc-300 hover:border-lime-400 disabled:opacity-25">↑</button><button type="button" aria-label={`Move ${name} down`} disabled={index === draftOrder.length - 1 || !(new Date(config?.draftStart).getTime() > Date.now())} onClick={() => moveDraftMember(index, index + 1)} className="rounded border border-white/10 px-2 py-1 text-zinc-300 hover:border-lime-400 disabled:opacity-25">↓</button></li>)}
        </ol>
        <div className="mt-5 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100"><strong>Upcoming season only:</strong> saving replaces the order for the scheduled future draft. It cannot rewrite previous draft results and becomes locked at the scheduled start time.</div>
        <label className="my-4 flex cursor-pointer items-start gap-3 text-sm text-amber-100"><input type="checkbox" className="mt-1 accent-amber-400" checked={draftOrderConfirm} disabled={!draftOrderDirty || !(new Date(config?.draftStart).getTime() > Date.now())} onChange={(event) => setDraftOrderConfirm(event.target.checked)} /><span>I reviewed this complete order and confirm it for the upcoming draft.</span></label>
        <Button disabled={busy || !draftOrderDirty || !draftOrderConfirm || !(new Date(config?.draftStart).getTime() > Date.now())} onClick={() => run({ action: 'saveDraftOrder', draftOrder }, () => setDraftOrderConfirm(false))}>Confirm draft order</Button>
      </Card><div className="grid gap-6"><Card icon={ListRestart} title="Draft rounds">
        <p className="mb-5 text-sm text-zinc-400">Set how many rounds the upcoming draft will contain. The board, pick numbering, timers, auto-pass, and completion message all use this value.</p>
        <Label>Number of rounds</Label><Input type="number" min="1" max="20" step="1" value={draftRounds} disabled={!(new Date(config?.draftStart).getTime() > Date.now())} onChange={(event) => { setDraftRounds(event.target.value); setDraftRoundsDirty(true); }} />
        <p className="mt-2 text-xs text-zinc-500">This setting locks when the scheduled draft begins.</p>
        <Button className="mt-4" disabled={busy || !draftRoundsDirty || !(new Date(config?.draftStart).getTime() > Date.now())} onClick={() => run({ action: 'saveDraftRounds', draftRounds: Number(draftRounds) }, () => setDraftRoundsDirty(false))}>Save draft rounds</Button>
      </Card><Card icon={CalendarClock} title="Draft clock">
        {new Date(config?.draftStart).getTime() > Date.now() ? <p className="mb-5 text-sm text-zinc-400">Choose how much active time each manager receives and the hours when the countdown is allowed to run.</p> : <div className="mb-5 flex gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200"><AlertTriangle className="shrink-0" size={20} /><span>Clock settings are locked because the scheduled draft has begun or passed. Set the next season’s future draft date first.</span></div>}
        <div className="space-y-4"><div><Label>Time per pick (active hours)</Label><Input type="number" min="0.25" max="72" step="0.25" value={pickWindowHours} disabled={!(new Date(config?.draftStart).getTime() > Date.now())} onChange={(event) => setPickWindowHours(event.target.value)} /><p className="mt-1.5 text-xs text-zinc-500">Example: 12 gives each manager twelve hours counted only during the active window below.</p></div><div className="grid grid-cols-2 gap-3"><div><Label>Clock starts daily</Label><Input type="time" value={draftActiveStart} disabled={!(new Date(config?.draftStart).getTime() > Date.now())} onChange={(event) => setDraftActiveStart(event.target.value)} /></div><div><Label>Clock pauses daily</Label><Input type="time" value={draftActiveEnd} disabled={!(new Date(config?.draftStart).getTime() > Date.now())} onChange={(event) => setDraftActiveEnd(event.target.value)} /></div></div><p className="text-xs text-zinc-500">These times use the draft timezone: {config?.draftTimeZone || 'America/Los_Angeles'}. The countdown freezes outside this daily window.</p><Button disabled={busy || !(new Date(config?.draftStart).getTime() > Date.now())} onClick={() => run({ action: 'saveDraftClock', pickWindowHours, draftActiveStartMinutes: timeToMinutes(draftActiveStart), draftActiveEndMinutes: timeToMinutes(draftActiveEnd) })}>Save draft clock</Button></div>
      </Card>
      <Card icon={CalendarClock} title="Draft date & time"><p className="mb-5 text-sm text-zinc-400">Current: {config?.draftStart ? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: config.draftTimeZone || 'America/Los_Angeles', timeZoneName: 'short' }).format(new Date(config.draftStart)) : 'Not set'}</p><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ action: 'saveDraft', draftLocalDateTime: draftStart || localDraftStart, draftTimeZone }, () => setDraftStart('')); }}><div><Label>Draft date and time</Label><Input type="datetime-local" value={draftStart || localDraftStart} onChange={(e) => setDraftStart(e.target.value)} required /><p className="mt-1.5 text-xs text-zinc-500">This time is interpreted in the selected timezone below.</p></div><div><Label>Timezone</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={draftTimeZone} onChange={(e) => { setDraftTimeZone(e.target.value); setDraftStart(''); }}>{TIME_ZONES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><p className="mt-1.5 text-xs text-zinc-500">Pacific Time is the league default. Select another zone when needed.</p></div><Button disabled={busy}>Save draft time</Button></form></Card></div>
        <div className="grid gap-6 lg:col-span-2 lg:grid-cols-2">
          <Card icon={Pencil} title="Edit a draft pick">
            <p className="mb-5 text-sm text-zinc-400">Correct or backfill one exact slot. Enter a player name, <strong className="text-white">PASS</strong>, or <strong className="text-white">RESET</strong>. RESET is allowed only for the latest completed pick; use the rewind tool for an earlier pick.</p>
            <div className="grid gap-3 sm:grid-cols-2"><div><Label>Manager</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={draftPick.team} onChange={(event) => { setDraftPick({ ...draftPick, team: event.target.value }); setDraftPickConfirm(false); }}>{draftOrder.map((name) => <option key={name} value={name}>{name}</option>)}</select></div><div><Label>Round</Label><Input type="number" min="1" max={draftRounds} step="1" value={draftPick.round} onChange={(event) => { setDraftPick({ ...draftPick, round: event.target.value }); setDraftPickConfirm(false); }} /></div></div>
            <div className="mt-4"><Label>Player, PASS, or RESET</Label><Input value={draftPick.pick} onChange={(event) => { setDraftPick({ ...draftPick, pick: event.target.value }); setDraftPickConfirm(false); }} placeholder="Player name, PASS, or RESET" /><p className="mt-2 text-xs text-zinc-500">This targets overall pick {draftPickNumber}. Backfilling a PASS does not disturb the manager currently on the clock.</p></div>
            <label className="my-4 flex cursor-pointer items-start gap-3 rounded-xl border border-amber-400/25 bg-amber-400/10 p-4 text-sm text-amber-100"><input type="checkbox" className="mt-1 accent-amber-400" checked={draftPickConfirm} onChange={(event) => setDraftPickConfirm(event.target.checked)} /><span>I reviewed the manager, round, and value and want to update this exact draft slot.</span></label>
            <Button danger={normalizeDraftCommand(draftPick.pick) === 'reset'} disabled={busy || !draftPickConfirm || !draftPick.pick.trim()} onClick={() => run({ action: 'setDraftPick', ...draftPick, confirmed: draftPickConfirm }, () => { setDraftPick((current) => ({ ...current, pick: '' })); setDraftPickConfirm(false); })}>Apply draft correction</Button>
          </Card>
          <Card icon={RotateCcw} title="Reset draft from a pick">
            <div className="mb-5 flex gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200"><AlertTriangle className="shrink-0" size={20} /><span><strong>Permanent rewind:</strong> picks before the selected number stay unchanged. The selected pick and every pick after it are cleared, including draft logs and notification records.</span></div>
            <Label>Restart from overall pick</Label><Input type="number" min="1" max={Math.max(1, draftOrder.length * Number(draftRounds || 1))} step="1" value={draftResetPick} onChange={(event) => { setDraftResetPick(event.target.value); setDraftResetConfirm(false); }} />
            <p className="mt-2 text-sm text-zinc-400">{draftResetPreview ? `Round ${draftResetPreview.round}: ${draftResetPreview.team} will be put back on the clock.` : 'Choose a valid overall pick.'}</p>
            <label className="my-4 flex cursor-pointer items-start gap-3 text-sm text-red-200"><input type="checkbox" className="mt-1 accent-red-500" checked={draftResetConfirm} onChange={(event) => setDraftResetConfirm(event.target.checked)} /><span>I understand this permanently erases this pick and everything after it.</span></label>
            <Button danger disabled={busy || !draftResetConfirm || !draftResetPreview || Number(draftResetPick) > draftOrder.length * Number(draftRounds || 1)} onClick={() => run({ action: 'resetDraftFromPick', pickNumber: Number(draftResetPick), confirmedReset: draftResetConfirm }, () => setDraftResetConfirm(false))}>Reset draft from this pick</Button>
          </Card>
        </div>
      </div>}
      {activeTab === 'commissioner' && authMode === 'developer' && <Card icon={ShieldCheck} title="Assign commissioner"><div className="mb-5 flex gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100"><AlertTriangle className="shrink-0 text-amber-300" size={20} /><span><strong>Developer-only control:</strong> changing the commissioner immediately transfers Commissioner Admin access to the selected member’s PIN. The previous commissioner will lose that access.</span></div><Label>Commissioner</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={commissionerName} onChange={(e) => { setCommissionerName(e.target.value); setCommissionerConfirm(false); }}>{members.map((name) => <option key={name} value={name}>{name}</option>)}</select><p className="mt-2 text-xs text-zinc-500">Current commissioner: {config?.commissionerName || 'Kevin'}</p><label className="my-4 flex cursor-pointer items-start gap-3 text-sm text-amber-100"><input type="checkbox" className="mt-1 accent-amber-400" checked={commissionerConfirm} onChange={(e) => setCommissionerConfirm(e.target.checked)} /><span>I understand that assigning {commissionerName} will immediately replace the current commissioner.</span></label><Button danger disabled={busy || !commissionerConfirm || commissionerName === config?.commissionerName} onClick={() => run({ action: 'assignCommissioner', commissionerName }, () => setCommissionerConfirm(false))}>Assign new commissioner</Button></Card>}
    </fieldset>
  </main><Footer /></div>;
}
