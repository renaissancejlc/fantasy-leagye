import React, { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, KeyRound, LogOut, Pencil, ShieldCheck, Vote } from 'lucide-react';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';

const api = async (payload) => {
  const response = await fetch('/.netlify/functions/commissioner-admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 404) throw new Error('Commissioner service was not found. Deploy the latest Netlify build, or run locally with Netlify Dev instead of plain Vite.');
  if (!response.ok) throw new Error(data.error || `Commissioner request failed (${response.status})`);
  return data;
};
const Card = ({ icon: Icon, title, children }) => <section className="rounded-2xl border border-white/10 bg-zinc-950/85 p-5 sm:p-7 shadow-2xl"><div className="mb-5 flex items-center gap-3"><span className="rounded-xl bg-lime-400/10 p-2 text-lime-300"><Icon size={22} /></span><h2 className="text-xl font-black uppercase tracking-wide">{title}</h2></div>{children}</section>;
const Input = (props) => <input {...props} className={`w-full rounded-xl border border-white/15 bg-black px-4 py-3 text-white outline-none transition focus:border-lime-400 ${props.className || ''}`} />;
const Label = ({ children }) => <label className="mb-1.5 block text-xs font-bold uppercase tracking-widest text-zinc-400">{children}</label>;
const Button = ({ children, danger = false, ...props }) => <button {...props} className={`rounded-xl px-5 py-3 font-black uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-40 ${danger ? 'bg-red-500 text-white hover:bg-red-400' : 'bg-lime-400 text-black hover:bg-lime-300'} ${props.className || ''}`}>{children}</button>;

export default function CommissionerAdmin() {
  const [pin, setPin] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [config, setConfig] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [voteForm, setVoteForm] = useState({ title: '', question: '', proposedBy: 'Reny', seasonBucket: '2027', windowDays: 7, yesLabel: 'Yes', noLabel: 'No' });
  const [draftStart, setDraftStart] = useState('');
  const [rename, setRename] = useState({ oldName: '', newName: '' });
  const [resetMember, setResetMember] = useState('');
  const [resetConfirm, setResetConfirm] = useState(false);
  const members = config?.members || [];
  const localDraftStart = useMemo(() => {
    if (!config?.draftStart) return '';
    const d = new Date(config.draftStart); const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, [config?.draftStart]);

  const run = async (payload, onSuccess) => {
    setBusy(true); setError(''); setNotice('');
    try { const data = await api({ ...payload, pin }); if (data.config) setConfig(data.config); setNotice(data.message || 'Saved'); onSuccess?.(data); }
    catch (err) { setError(err.message); if (/PIN/i.test(err.message)) setAuthenticated(false); }
    finally { setBusy(false); }
  };
  const signIn = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const data = await api({ action: 'status', pin }); setConfig(data.config); setAuthenticated(true); setRename({ oldName: data.config.members?.[0] || '', newName: '' }); setResetMember(data.config.members?.[0] || ''); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  if (!authenticated) return <div className="min-h-screen bg-black text-white"><NavBar /><main className="mx-auto max-w-md px-6 py-24"><div className="rounded-3xl border border-lime-400/25 bg-zinc-950 p-8 shadow-[0_0_80px_rgba(163,230,53,.08)]"><ShieldCheck className="mb-5 text-lime-400" size={42} /><p className="mb-2 text-xs font-black uppercase tracking-[.3em] text-lime-400">Restricted access</p><h1 className="mb-3 text-3xl font-black">Commissioner Admin</h1><p className="mb-7 text-zinc-400">Sign in with Reny’s existing league PIN. The PIN is verified securely and is never stored in this browser.</p><form onSubmit={signIn}><Label>Reny’s PIN</Label><Input type="password" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} required /><Button disabled={busy || !pin} className="mt-4 w-full">{busy ? 'Verifying…' : 'Unlock Admin'}</Button></form>{error && <p className="mt-4 text-sm text-red-400">{error}</p>}</div></main><Footer /></div>;

  return <div className="min-h-screen bg-black text-white"><NavBar /><main className="mx-auto max-w-6xl px-5 py-16 sm:px-8"><header className="mb-10 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"><div><p className="mb-2 text-xs font-black uppercase tracking-[.3em] text-lime-400">Authenticated as Reny</p><h1 className="text-4xl font-black uppercase sm:text-6xl">Commissioner HQ</h1><p className="mt-3 max-w-2xl text-zinc-400">Manage league operations. Changes take effect on the live Draft and Votes pages.</p></div><button onClick={() => { setAuthenticated(false); setPin(''); setConfig(null); }} className="flex items-center gap-2 self-start rounded-xl border border-white/15 px-4 py-2 text-sm text-zinc-300 hover:border-white/30"><LogOut size={16} /> Lock admin</button></header>
    {(notice || error) && <div className={`mb-6 rounded-xl border px-4 py-3 text-sm ${error ? 'border-red-500/40 bg-red-500/10 text-red-300' : 'border-lime-400/30 bg-lime-400/10 text-lime-200'}`}>{error || notice}</div>}
    <div className="grid gap-6 lg:grid-cols-2">
      <Card icon={Vote} title="Publish a new vote"><p className="mb-5 text-sm text-zinc-400">Publishing replaces the active motion. Existing votes remain in the archive. The header and full explanation below are shown directly to league voters.</p><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ action: 'saveVote', ...voteForm }, () => setVoteForm((v) => ({ ...v, title: '', question: '' }))); }}><div><Label>Main vote header</Label><Input value={voteForm.title} onChange={(e) => setVoteForm({ ...voteForm, title: e.target.value })} placeholder="Example: 2028 Keeper League Format" required /><p className="mt-1.5 text-xs text-zinc-500">A short, recognizable title displayed at the top of the vote and in the results archive.</p></div><div><Label>Description, question & clarifying notes</Label><textarea className="min-h-32 w-full rounded-xl border border-white/15 bg-black px-4 py-3 outline-none focus:border-lime-400" value={voteForm.question} onChange={(e) => setVoteForm({ ...voteForm, question: e.target.value })} placeholder="Clearly state what members are deciding. Include any rules, context, or follow-up steps needed to understand the vote." required /><p className="mt-1.5 text-xs text-zinc-500">This is the complete voter-facing explanation. Clearly word the question and add notes that clarify the vote’s intent.</p></div><div className="grid grid-cols-2 gap-3"><div><Label>Proposed by</Label><Input value={voteForm.proposedBy} onChange={(e) => setVoteForm({ ...voteForm, proposedBy: e.target.value })} required /></div><div><Label>Season</Label><Input value={voteForm.seasonBucket} onChange={(e) => setVoteForm({ ...voteForm, seasonBucket: e.target.value })} required /></div><div><Label>Open for (days)</Label><Input type="number" min="1" max="90" step="1" value={voteForm.windowDays} onChange={(e) => setVoteForm({ ...voteForm, windowDays: e.target.value })} required /></div><div><Label>Yes label</Label><Input value={voteForm.yesLabel} onChange={(e) => setVoteForm({ ...voteForm, yesLabel: e.target.value })} /></div><div><Label>No label</Label><Input value={voteForm.noLabel} onChange={(e) => setVoteForm({ ...voteForm, noLabel: e.target.value })} /></div></div><Button disabled={busy}>Publish vote</Button></form></Card>
      <Card icon={CalendarClock} title="Draft date & time"><p className="mb-5 text-sm text-zinc-400">Current: {config?.draftStart ? new Date(config.draftStart).toLocaleString() : 'Not set'}</p><form onSubmit={(e) => { e.preventDefault(); run({ action: 'saveDraft', draftStart: new Date(draftStart || localDraftStart).toISOString() }); }}><Label>New local date and time</Label><Input type="datetime-local" value={draftStart || localDraftStart} onChange={(e) => setDraftStart(e.target.value)} required /><Button disabled={busy} className="mt-4">Save draft time</Button></form></Card>
      <Card icon={Pencil} title="Rename a member"><p className="mb-5 text-sm text-zinc-400">Updates the draft board, voting roster, and the member’s PIN identity. Historical vote records remain unchanged.</p><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run({ action: 'renameMember', ...rename }, () => setRename({ oldName: '', newName: '' })); }}><div><Label>Current name</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={rename.oldName} onChange={(e) => setRename({ ...rename, oldName: e.target.value })}>{members.map((name) => <option key={name}>{name}</option>)}</select></div><div><Label>New name</Label><Input value={rename.newName} onChange={(e) => setRename({ ...rename, newName: e.target.value })} required /></div><Button disabled={busy}>Rename member</Button></form></Card>
      <Card icon={KeyRound} title="Reset a member PIN"><div className="mb-5 flex gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200"><AlertTriangle className="shrink-0" size={20} /><span>This permanently invalidates the current PIN. The member must create a new one before voting or drafting.</span></div><Label>Member</Label><select className="w-full rounded-xl border border-white/15 bg-black px-4 py-3" value={resetMember} onChange={(e) => { setResetMember(e.target.value); setResetConfirm(false); }}>{members.map((name) => <option key={name}>{name}</option>)}</select><label className="my-4 flex cursor-pointer items-start gap-3 text-sm text-zinc-300"><input type="checkbox" className="mt-1 accent-red-500" checked={resetConfirm} onChange={(e) => setResetConfirm(e.target.checked)} /><span>I understand this permanently deletes {resetMember || 'this member'}’s current PIN credentials.</span></label><Button danger disabled={busy || !resetMember || !resetConfirm} onClick={() => run({ action: 'resetPin', member: resetMember }, () => setResetConfirm(false))}>Permanently reset PIN</Button></Card>
    </div>
  </main><Footer /></div>;
}
