import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, Code2, DollarSign, KeyRound, LogOut, Pencil, ShieldCheck, Vote } from 'lucide-react';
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

const api = async (payload) => {
  const response = await fetch('/.netlify/functions/commissioner-admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 404) throw new Error('Commissioner service was not found. Deploy the latest Netlify build, or run locally with Netlify Dev instead of plain Vite.');
  if (!response.ok) throw new Error(data.error || `Commissioner request failed (${response.status})`);
  return data;
};
const SECTION_IDS = { 'Publish a new vote': 'vote-settings', 'Draft date & time': 'draft-settings', 'Rename a member': 'member-settings', 'Manage league dues': 'dues-settings', 'Reset a member PIN': 'pin-settings', 'Assign commissioner': 'commissioner-settings' };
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
  const [draftStart, setDraftStart] = useState('');
  const [draftTimeZone, setDraftTimeZone] = useState('America/Los_Angeles');
  const [rename, setRename] = useState({ oldName: '', newName: '' });
  const [resetMember, setResetMember] = useState('');
  const [resetConfirm, setResetConfirm] = useState(false);
  const [duesPaid, setDuesPaid] = useState([]);
  const [duesSeason, setDuesSeason] = useState('2026');
  const [venmoHandle, setVenmoHandle] = useState('reny-carr');
  const [duesResetConfirm, setDuesResetConfirm] = useState(false);
  const [duesDirty, setDuesDirty] = useState(false);
  const [commissionerName, setCommissionerName] = useState('Kevin');
  const [commissionerConfirm, setCommissionerConfirm] = useState(false);
  const members = config?.members || [];
  useEffect(() => {
    if (!config) return;
    setDuesPaid(Array.isArray(config.paidMembers) ? config.paidMembers : []);
    setDuesSeason(String(config.duesSeason || new Date().getFullYear()));
    setVenmoHandle(String(config.venmoHandle || 'reny-carr'));
    setCommissionerName(String(config.commissionerName || 'Kevin'));
    setCommissionerConfirm(false);
    setDuesDirty(false);
    setDuesResetConfirm(false);
  }, [config]);
  const localDraftStart = useMemo(() => {
    if (!config?.draftStart) return '';
    return zonedInputValue(config.draftStart, draftTimeZone);
  }, [config?.draftStart, draftTimeZone]);

  const run = async (payload, onSuccess) => {
    setBusy(true); setError(''); setNotice('');
    try { const data = await api({ ...payload, pin, authMode }); if (data.config) setConfig(data.config); if (data.adminName) setAdminName(data.adminName); setNotice(data.message || 'Saved'); onSuccess?.(data); }
    catch (err) { setError(err.message); if (/PIN/i.test(err.message)) setAuthenticated(false); }
    finally { setBusy(false); }
  };
  const jumpTo = (id) => {
    const section = document.getElementById(id);
    if (!section) return;
    document.querySelectorAll('.commissioner-section-highlight').forEach((node) => node.classList.remove('commissioner-section-highlight'));
    section.classList.add('commissioner-section-highlight');
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.setTimeout(() => section.classList.remove('commissioner-section-highlight'), 2200);
  };
  const signIn = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const data = await api({ action: 'status', pin, authMode }); const roster = data.config.members || []; const proposer = roster.includes(data.adminName) ? data.adminName : (roster.includes('Kevin') ? 'Kevin' : roster[0] || ''); setConfig(data.config); setAdminName(data.adminName); setVoteForm((form) => ({ ...form, proposedBy: proposer })); setDraftTimeZone(data.config.draftTimeZone || 'America/Los_Angeles'); setAuthenticated(true); setRename({ oldName: roster[0] || '', newName: '' }); setResetMember(roster[0] || ''); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  if (!authenticated) return <div className="relative min-h-screen bg-black text-white"><NavBar /><main className="mx-auto max-w-md px-6 py-24"><div className="rounded-3xl border border-lime-400/25 bg-zinc-950 p-8 shadow-[0_0_80px_rgba(163,230,53,.08)]"><ShieldCheck className="mb-5 text-lime-400" size={42} /><p className="mb-2 text-xs font-black uppercase tracking-[.3em] text-lime-400">{authMode === 'developer' ? 'Developer access' : 'Restricted access'}</p><h1 className="mb-3 text-3xl font-black">{authMode === 'developer' ? 'Developer Admin' : 'Commissioner Admin'}</h1><p className="mb-7 text-zinc-400">Sign in with {authMode === 'developer' ? 'Reny’s developer PIN' : 'the current commissioner’s PIN'}. The PIN is verified securely and is never stored in this browser.</p><form onSubmit={signIn}><Label>{authMode === 'developer' ? 'Reny’s PIN' : 'Commissioner PIN'}</Label><Input type="password" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} required /><Button disabled={busy || !pin} className="mt-4 w-full">{busy ? 'Verifying…' : `Unlock ${authMode === 'developer' ? 'Developer' : 'Commissioner'} Access`}</Button></form>{error && <p className="mt-4 text-sm text-red-400">{error}</p>}</div></main><button type="button" onClick={() => { setAuthMode((mode) => mode === 'developer' ? 'commissioner' : 'developer'); setPin(''); setError(''); }} className="fixed bottom-5 right-5 flex items-center gap-2 rounded-full border border-white/10 bg-zinc-950/90 px-4 py-2 text-xs font-semibold text-zinc-400 shadow-xl backdrop-blur transition hover:border-lime-400/40 hover:text-lime-300"><Code2 size={15} />{authMode === 'developer' ? 'Commissioner access' : 'Developer access'}</button><Footer /></div>;

  return <div className="min-h-screen bg-black text-white"><NavBar /><main className="mx-auto max-w-6xl px-5 py-16 sm:px-8"><header className="mb-10 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"><div><p className="mb-4 inline-flex rounded-full border border-lime-400/30 bg-lime-400/10 px-5 py-2 text-lg font-black tracking-wide text-lime-300 shadow-[0_0_32px_rgba(163,230,53,.12)] sm:text-xl">Welcome, {adminName || (authMode === 'developer' ? 'Reny' : 'Kevin')}.</p><h1 className="text-4xl font-black uppercase sm:text-6xl">{authMode === 'developer' ? 'Developer Admin HQ' : 'Commissioner HQ'}</h1><p className="mt-3 max-w-2xl text-zinc-400">Manage league operations. Changes take effect on the live Draft and Votes pages.</p></div><button onClick={() => { setAuthenticated(false); setPin(''); setConfig(null); setAdminName(''); }} className="flex items-center gap-2 self-start rounded-xl border border-white/15 px-4 py-2 text-sm text-zinc-300 hover:border-white/30"><LogOut size={16} /> Lock admin</button></header>
    <nav aria-label="Commissioner page sections" className="mb-6 rounded-2xl border border-lime-400/20 bg-lime-400/[.06] p-4 sm:p-5"><p className="mb-1 text-xs font-black uppercase tracking-[.25em] text-lime-300">What you can manage</p><p className="mb-4 text-sm text-zinc-400">Choose a capability to jump directly to it.</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">{[
      ['vote-settings', 'Create a vote', 'Name, explain, and schedule voting'],
      ['dues-settings', 'Manage dues', 'Reset a season and record payments'],
      ['member-settings', 'Rename a member', 'Update draft and voting identity'],
      ['pin-settings', 'Reset a PIN', 'Let a member create a replacement'],
      ['draft-settings', 'Schedule the draft', 'Set the date, time, and timezone'],
      ...(authMode === 'developer' ? [['commissioner-settings', 'Assign commissioner', 'Developer-only leadership control']] : []),
    ].map(([id, title, description], index) => <button key={id} type="button" onClick={() => jumpTo(id)} className="rounded-xl border border-white/10 bg-black/60 p-3 text-left transition hover:border-lime-400/50 hover:bg-lime-400/10"><span className="mb-1 block text-xs font-black text-lime-400">0{index + 1}</span><span className="block font-bold text-white">{title}</span><span className="mt-1 block text-xs text-zinc-500">{description}</span></button>)}</div></nav>
    {(notice || error) && <div className={`mb-6 rounded-xl border px-4 py-3 text-sm ${error ? 'border-red-500/40 bg-red-500/10 text-red-300' : 'border-lime-400/30 bg-lime-400/10 text-lime-200'}`}>{error || notice}</div>}
    <div className="grid gap-6 lg:grid-cols-2">
      <Card icon={Vote} title="Publish a new vote"><p className="mb-5 text-sm text-zinc-400">Publishing replaces the active motion. Existing votes remain in the archive. The header and full explanation below are shown directly to league voters.</p><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ action: 'saveVote', ...voteForm }, () => setVoteForm((v) => ({ ...v, title: '', question: '' }))); }}><div><Label>Main vote header</Label><Input value={voteForm.title} onChange={(e) => setVoteForm({ ...voteForm, title: e.target.value })} placeholder="Example: 2028 Keeper League Format" required /><p className="mt-1.5 text-xs text-zinc-500">A short, recognizable title displayed at the top of the vote and in the results archive.</p></div><div><Label>Description, question & clarifying notes</Label><textarea className="min-h-32 w-full rounded-xl border border-white/15 bg-black px-4 py-3 outline-none focus:border-lime-400" value={voteForm.question} onChange={(e) => setVoteForm({ ...voteForm, question: e.target.value })} placeholder="Clearly state what members are deciding. Include any rules, context, or follow-up steps needed to understand the vote." required /><p className="mt-1.5 text-xs text-zinc-500">This is the complete voter-facing explanation. Clearly word the question and add notes that clarify the vote’s intent, as this cannot be edited.</p></div><div className="grid grid-cols-2 gap-3"><div><Label>Proposed by</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={voteForm.proposedBy} onChange={(e) => setVoteForm({ ...voteForm, proposedBy: e.target.value })} required>{members.map((name) => <option key={name} value={name}>{name}</option>)}</select></div><div><Label>Season</Label><Input value={voteForm.seasonBucket} onChange={(e) => setVoteForm({ ...voteForm, seasonBucket: e.target.value })} required /></div><div><Label>Open for (days)</Label><Input type="number" min="1" max="90" step="1" value={voteForm.windowDays} onChange={(e) => setVoteForm({ ...voteForm, windowDays: e.target.value })} required /></div><div><Label>Yes label</Label><Input value={voteForm.yesLabel} onChange={(e) => setVoteForm({ ...voteForm, yesLabel: e.target.value })} /></div><div><Label>No label</Label><Input value={voteForm.noLabel} onChange={(e) => setVoteForm({ ...voteForm, noLabel: e.target.value })} /></div></div><Button disabled={busy}>Publish vote</Button></form></Card>
      <Card icon={DollarSign} title="Manage league dues">
        <p className="mb-5 text-sm text-zinc-400">Check off paid managers, review the complete list, then explicitly save before anything appears on the public dues page.</p>
        <div className="mb-5 grid gap-4 sm:grid-cols-2"><div><Label>Dues season</Label><Input type="number" min="2026" max="2100" step="1" value={duesSeason} onChange={(e) => { setDuesSeason(e.target.value); setDuesDirty(true); }} /></div><div><Label>Venmo account</Label><div className="relative"><span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500">@</span><Input className="pl-8" value={venmoHandle.replace(/^@/, '')} onChange={(e) => { setVenmoHandle(e.target.value.replace(/^@/, '')); setDuesDirty(true); }} placeholder="username" /></div><p className="mt-1.5 text-xs text-zinc-500">All dues payment links will point to this account.</p></div></div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {members.map((name) => <label key={name} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition ${duesPaid.includes(name) ? 'border-green-500/40 bg-green-500/10 text-green-200' : 'border-white/10 bg-black text-zinc-400'}`}><input type="checkbox" className="accent-lime-400" checked={duesPaid.includes(name)} onChange={() => { setDuesPaid((paid) => paid.includes(name) ? paid.filter((member) => member !== name) : [...paid, name]); setDuesDirty(true); }} />{name}</label>)}
        </div>
        <p className="mt-3 text-xs text-zinc-500">{duesPaid.length} of {members.length} marked paid. Unsaved edits do not affect the public page.</p>
        <div className="mt-6 rounded-xl border border-red-500/30 bg-red-500/10 p-4"><div className="flex gap-3 text-sm text-red-200"><AlertTriangle className="shrink-0" size={20} /><span><strong>New-season reset:</strong> publishing a cleared checklist replaces the currently displayed payment statuses. Treat this as permanent.</span></div><label className="mt-3 flex cursor-pointer items-start gap-2 text-xs text-red-200"><input type="checkbox" className="mt-0.5 accent-red-500" checked={duesResetConfirm} onChange={(e) => setDuesResetConfirm(e.target.checked)} />I understand and want to prepare everyone as not yet paid.</label><button type="button" disabled={!duesResetConfirm} onClick={() => { setDuesPaid([]); setDuesDirty(true); setDuesResetConfirm(false); }} className="mt-3 rounded-lg border border-red-500/50 px-3 py-2 text-xs font-bold uppercase text-red-300 transition hover:bg-red-500/10 disabled:opacity-40">Reset checklist to unpaid</button></div>
        <Button disabled={busy || !duesDirty} className="mt-5 w-full" onClick={() => run({ action: 'saveDues', duesSeason, venmoHandle, paidMembers: duesPaid })}>{busy ? 'Saving…' : 'Save Dues Changes'}</Button>
      </Card>
      <Card icon={Pencil} title="Rename a member"><p className="mb-5 text-sm text-zinc-400">Updates the draft board, voting roster, and the member’s PIN identity. Historical vote records remain unchanged.</p><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ action: 'renameMember', ...rename }, () => setRename({ oldName: '', newName: '' })); }}><div><Label>Current name</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={rename.oldName} onChange={(e) => setRename({ ...rename, oldName: e.target.value })}>{members.map((name) => <option key={name}>{name}</option>)}</select></div><div><Label>New name</Label><Input value={rename.newName} onChange={(e) => setRename({ ...rename, newName: e.target.value })} required /></div><Button disabled={busy}>Rename member</Button></form></Card>
      <Card icon={KeyRound} title="Reset a member PIN"><div className="mb-5 flex gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200"><AlertTriangle className="shrink-0" size={20} /><span>This permanently invalidates the current PIN. The member must create a new one before voting or drafting.</span></div><Label>Member</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={resetMember} onChange={(e) => { setResetMember(e.target.value); setResetConfirm(false); }}>{members.map((name) => <option key={name}>{name}</option>)}</select><label className="my-4 flex cursor-pointer items-start gap-3 text-sm text-zinc-300"><input type="checkbox" className="mt-1 accent-red-500" checked={resetConfirm} onChange={(e) => setResetConfirm(e.target.checked)} /><span>I understand this permanently deletes {resetMember || 'this member'}’s current PIN credentials.</span></label><Button danger disabled={busy || !resetMember || !resetConfirm} onClick={() => run({ action: 'resetPin', member: resetMember }, () => setResetConfirm(false))}>Permanently reset PIN</Button></Card>
      <Card icon={CalendarClock} title="Draft date & time"><p className="mb-5 text-sm text-zinc-400">Current: {config?.draftStart ? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: config.draftTimeZone || 'America/Los_Angeles', timeZoneName: 'short' }).format(new Date(config.draftStart)) : 'Not set'}</p><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ action: 'saveDraft', draftLocalDateTime: draftStart || localDraftStart, draftTimeZone }, () => setDraftStart('')); }}><div><Label>Draft date and time</Label><Input type="datetime-local" value={draftStart || localDraftStart} onChange={(e) => setDraftStart(e.target.value)} required /><p className="mt-1.5 text-xs text-zinc-500">This time is interpreted in the selected timezone below.</p></div><div><Label>Timezone</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={draftTimeZone} onChange={(e) => { setDraftTimeZone(e.target.value); setDraftStart(''); }}>{TIME_ZONES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><p className="mt-1.5 text-xs text-zinc-500">Pacific Time is the league default. Select another zone when needed.</p></div><Button disabled={busy}>Save draft time</Button></form></Card>
      {authMode === 'developer' && <Card icon={ShieldCheck} title="Assign commissioner"><div className="mb-5 flex gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-100"><AlertTriangle className="shrink-0 text-amber-300" size={20} /><span><strong>Developer-only control:</strong> changing the commissioner immediately transfers Commissioner Admin access to the selected member’s PIN. The previous commissioner will lose that access.</span></div><Label>Commissioner</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={commissionerName} onChange={(e) => { setCommissionerName(e.target.value); setCommissionerConfirm(false); }}>{members.map((name) => <option key={name} value={name}>{name}</option>)}</select><p className="mt-2 text-xs text-zinc-500">Current commissioner: {config?.commissionerName || 'Kevin'}</p><label className="my-4 flex cursor-pointer items-start gap-3 text-sm text-amber-100"><input type="checkbox" className="mt-1 accent-amber-400" checked={commissionerConfirm} onChange={(e) => setCommissionerConfirm(e.target.checked)} /><span>I understand that assigning {commissionerName} will immediately replace the current commissioner.</span></label><Button danger disabled={busy || !commissionerConfirm || commissionerName === config?.commissionerName} onClick={() => run({ action: 'assignCommissioner', commissionerName }, () => setCommissionerConfirm(false))}>Assign new commissioner</Button></Card>}
    </div>
  </main><Footer /></div>;
}
