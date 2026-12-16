import React, { useEffect, useState } from 'react';
import NavBar from '../components/NavBar';
import Footer from '../components/Footer';

const fallbackDraftOrder = [
  'River',
  'Julio',
  'Callie',
  'Kevin',
  'Dustin',
  'Raphy',
  'Daisy',
  'Tariq',
  'Dad',
  'Christian',
  'Utsav',
  'Simon',
];
const formatClockTime = (minutes) => {
  const value = Number(minutes);
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
};

export default function DraftOrder() {
  const [config, setConfig] = useState({ draftOrder: fallbackDraftOrder, draftStart: '2026-08-15T09:30:00-07:00', draftTimeZone: 'America/Los_Angeles', draftOrderSeason: '2026', pickWindowHours: 12, draftActiveStartMinutes: 480, draftActiveEndMinutes: 1380 });
  useEffect(() => {
    fetch('/.netlify/functions/league-config').then((response) => response.ok ? response.json() : Promise.reject())
      .then(({ config: nextConfig }) => setConfig({
        ...nextConfig,
        draftOrder: nextConfig.draftOrder?.length ? nextConfig.draftOrder : nextConfig.members?.length ? nextConfig.members : fallbackDraftOrder,
      }))
      .catch(() => {});
  }, []);
  const draftDate = new Date(config.draftStart);
  const draftDateLabel = Number.isFinite(draftDate.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short', timeZone: config.draftTimeZone || 'America/Los_Angeles', timeZoneName: undefined }).format(draftDate)
    : 'Date to be announced';
  const draftOrder = config.draftOrder || fallbackDraftOrder;
  return (
    <div className="min-h-screen bg-black font-sans text-white">
      <NavBar />
      <main className="mx-auto max-w-5xl px-6 py-20">
        <div className="text-xs font-black uppercase tracking-[0.3em] text-lime-400">Official · {config.draftOrderSeason || new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: config.draftTimeZone || 'America/Los_Angeles' }).format(draftDate)}</div>
        <h1 className="mt-4 text-5xl font-black uppercase tracking-tight md:text-7xl">Rookie Draft Order</h1>
        <p className="mt-6 max-w-3xl text-lg leading-relaxed text-zinc-300">
          The 12-team keeper draft begins <strong className="text-white">{draftDateLabel}</strong>. It runs for three rookie-only rounds in fixed standard order—not snake order—with <strong className="text-white">{config.pickWindowHours || 12} active hours</strong> allowed for each pick or pass. The clock runs daily from <strong className="text-white">{formatClockTime(config.draftActiveStartMinutes ?? 480)} to {formatClockTime(config.draftActiveEndMinutes ?? 1380)}</strong> in the configured draft timezone.
        </p>

        <ol className="mt-12 grid grid-cols-1 gap-px overflow-hidden border border-zinc-800 bg-zinc-800 sm:grid-cols-2">
          {draftOrder.map((name, index) => (
            <li key={name} className="flex items-center gap-5 bg-zinc-950 px-6 py-5">
              <span className="w-10 font-mono text-xl font-bold text-lime-400">{String(index + 1).padStart(2, '0')}</span>
              <span className="text-xl font-black uppercase tracking-wide">{name}</span>
            </li>
          ))}
        </ol>

        <div className="mt-10 border-l-4 border-lime-400 bg-zinc-900 px-6 py-5 text-zinc-300">
          This exact order repeats in rounds one, two, and three. Free agency resumes 24 hours after the final draft pick or pass.
        </div>

        <a href="/draft" className="mt-10 inline-block rounded bg-lime-400 px-8 py-4 text-sm font-black uppercase tracking-wider text-black transition hover:bg-lime-300">
          Enter Draft Room
        </a>
      </main>
      <Footer />
    </div>
  );
}
