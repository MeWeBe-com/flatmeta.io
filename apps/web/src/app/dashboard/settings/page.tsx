'use client';

import { useEffect, useState } from 'react';
import { SITE_HOST } from '@/lib/config';
import Link from 'next/link';
import { AtSign, KeyRound, Save, User } from 'lucide-react';
import { ApiError, api, patch, post, put } from '@/lib/api';
import type { AvatarLook, Country } from '@/lib/types';
import { ACCESSORIES, COLORS, FACES, FaceBadge } from '@/components/face-badge';
import { AVATAR_STYLES } from '@/lib/emotes';
import { useGame, useSession } from '@/components/providers';
import { SectionTitle, Spinner } from '@/components/ui';

export default function SettingsPage() {
  const { me, refresh } = useSession();
  const { toast } = useGame();
  const u = me.user;
  const [form, setForm] = useState({ displayName: '', username: '', bio: '', homeCountry: '' });
  const [look, setLook] = useState<AvatarLook>({ face: '🙂', color: COLORS[1]! });
  const [countries, setCountries] = useState<Country[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!u) return;
    setForm({ displayName: u.displayName, username: u.username, bio: u.bio ?? '', homeCountry: u.homeCountry ?? '' });
    if (u.avatar) setLook(u.avatar);
  }, [u]);
  useEffect(() => {
    api<{ countries: Country[] }>('/countries').then((r) => setCountries(r.countries)).catch(() => undefined);
  }, []);

  const fail = (e: unknown) => toast({ kind: 'error', title: e instanceof ApiError ? e.message : 'That did not work' });
  const saveProfile = async () => {
    setSaving(true);
    try {
      await patch('/me', { displayName: form.displayName, username: form.username, bio: form.bio || null, homeCountry: form.homeCountry || null, avatar: { face: look.face, color: look.color, ...(look.accessory ? { accessory: look.accessory } : {}), ...(look.style && look.style !== 'classic' ? { style: look.style } : {}) } });
      await refresh();
      toast({ kind: 'success', title: 'Profile saved' });
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  if (!u) return <div className="skeleton h-64" />;
  return (
    <div className="space-y-8 max-w-3xl">
      <SectionTitle>Settings</SectionTitle>
      {/* UK subscription rules (31 Dec 2026): "Cancel online any time in Settings > Plan and billing". */}
      <section className="surface p-6 flex flex-wrap items-center gap-3" aria-label="Plan and billing">
        <div className="flex-1 min-w-0">
          <h2 className="font-semibold">Plan and billing</h2>
          <p className="text-sm muted">See your plan, change your card, or cancel online.</p>
        </div>
        <Link href="/dashboard/billing" className="btn-ghost min-h-11">Manage or cancel plan</Link>
      </section>

      <section className="surface p-6 space-y-5">
        <h2 className="font-bold flex items-center gap-2"><User size={16} /> Profile and look</h2>
        <div className="flex items-center gap-4">
          <FaceBadge look={look} size={72} />
          <p className="text-sm muted">This is how you appear when you walk on the map and in chat. Guests get a random look.</p>
        </div>
        <div>
          <div className="label">Face</div>
          <div className="flex flex-wrap gap-1.5">{FACES.map((f) => <button key={f} type="button" aria-pressed={look.face === f} aria-label={`Face ${f}`} onClick={() => setLook({ ...look, face: f })} className={`size-10 rounded-xl text-xl grid place-items-center ${look.face === f ? 'bg-white/15 ring-2 ring-[var(--color-teal)]' : 'bg-white/5 hover:bg-white/10'}`}>{f}</button>)}</div>
        </div>
        <div className="grid sm:grid-cols-2 gap-5">
          <div>
            <div className="label">Colour</div>
            <div className="flex flex-wrap gap-2">{COLORS.map((c) => <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={look.color === c} onClick={() => setLook({ ...look, color: c })} className={`size-8 rounded-full ${look.color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[var(--bg)]' : ''}`} style={{ background: c }} />)}</div>
          </div>
          <div>
            <div className="label">Accessory</div>
            <div className="flex flex-wrap gap-1.5">{ACCESSORIES.map((a) => <button key={a || 'none'} type="button" aria-pressed={(look.accessory ?? '') === a} aria-label={a ? `Accessory ${a}` : 'No accessory'} onClick={() => setLook({ ...look, accessory: a || undefined })} className={`size-9 rounded-xl grid place-items-center ${(look.accessory ?? '') === a ? 'bg-white/15 ring-2 ring-[var(--color-teal)]' : 'bg-white/5 hover:bg-white/10'}`}>{a || '∅'}</button>)}</div>
          </div>
          <div>
            <div className="label">Style</div>
            <div className="flex flex-wrap gap-1.5">{AVATAR_STYLES.map((st) => <button key={st.key} type="button" aria-pressed={(look.style ?? 'classic') === st.key} onClick={() => setLook({ ...look, style: st.key })} className={`h-9 px-3 rounded-xl text-sm ${(look.style ?? 'classic') === st.key ? 'bg-white/15 ring-2 ring-[var(--color-teal)]' : 'bg-white/5 hover:bg-white/10'}`}>{st.label}</button>)}</div>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="block"><span className="label">Display name</span><input className="input" maxLength={40} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
          <label className="block"><span className="label">Username <span className="muted font-normal">· your link: {SITE_HOST}/@{form.username || '…'}</span></span><input className="input" maxLength={20} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })} /></label>
        </div>
        <label className="block"><span className="label">Bio</span><textarea className="input" rows={3} maxLength={280} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} /></label>
        <label className="block max-w-xs"><span className="label">Home country</span>
          <select className="input" value={form.homeCountry} onChange={(e) => setForm({ ...form, homeCountry: e.target.value })}>
            <option value="">Not set</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{c.flag} {c.name}</option>)}
          </select>
        </label>
        <button className="btn-primary" disabled={saving} onClick={() => void saveProfile()}>{saving ? <Spinner /> : <Save size={16} />} Save profile</button>
      </section>

      <WeeklyEmailCard on={u.weeklyEmail !== false} onChanged={refresh} />
      <PasswordCard hasPassword={u.hasPassword} email={u.email} onChanged={refresh} />
      <EmailCard hasPassword={u.hasPassword} email={u.email} />
    </div>
  );
}

function PasswordCard({ hasPassword, email, onChanged }: { hasPassword: boolean; email: string; onChanged: () => Promise<void> }) {
  const { toast } = useGame();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast({ kind: 'success', title: ok });
      setCurrent('');
      setNext('');
      setCode('');
      setSent(false);
      await onChanged();
    } catch (e) {
      toast({ kind: 'error', title: e instanceof ApiError ? e.message : 'That did not work' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="surface p-6 space-y-4">
      <h2 className="font-bold flex items-center gap-2"><KeyRound size={16} /> Password <span className="chip">{hasPassword ? 'Set' : 'Optional'}</span></h2>
      <p className="text-sm muted">You can always sign in with an emailed code. A password is an extra way in, handy on shared devices. Use at least 10 characters.</p>
      {hasPassword ? (
        <div className="grid sm:grid-cols-2 gap-3 max-w-xl">
          <label><span className="label">Current password</span><input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
          <label><span className="label">New password</span><input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
          <div className="flex gap-2 sm:col-span-2">
            <button className="btn-primary" disabled={busy || !current || next.length < 10} onClick={() => void run(() => put('/me/password', { password: next, current }), 'Password changed')}>Change password</button>
            <button className="btn-ghost" disabled={busy || !current} onClick={() => void run(() => put('/me/password', { password: null, current }), 'Password removed')}>Remove password</button>
          </div>
          <p className="text-xs muted sm:col-span-2">Changing your password signs out your other devices. <Link className="underline" href="/login/reset-password">Forgot your current password?</Link></p>
        </div>
      ) : (
        <div className="space-y-3 max-w-xl">
          {!sent ? (
            <button className="btn-ghost" disabled={busy} onClick={() => void run(async () => { await post('/auth/request-code', { email }); }, `We emailed a code to ${email}`).then(() => setSent(true))}>Email me a code to set a password</button>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              <label><span className="label">6-digit code</span><input className="input" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>
              <label><span className="label">New password</span><input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
              <button className="btn-primary sm:col-span-2" disabled={busy || code.length !== 6 || next.length < 10} onClick={() => void run(() => put('/me/password', { password: next, code }), 'Password set')}>Set password</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Change email (3 Dec 2026 email audit): confirm it is you (current password, or a code sent to the current address),
 * then open the link we send to the new address. The old address is told, and every device is signed out.
 */
function EmailCard({ hasPassword, email }: { hasPassword: boolean; email: string }) {
  const { toast } = useGame();
  const [next, setNext] = useState('');
  const [current, setCurrent] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => toast({ kind: 'error', title: e instanceof ApiError ? e.message : 'That did not work' });
  const submit = async () => {
    setBusy(true);
    try {
      await post('/me/email', { email: next, ...(hasPassword ? { current } : { code }) });
      setPending(true);
      setCurrent('');
      setCode('');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="surface p-6 space-y-4" data-testid="email-card">
      <h2 className="font-bold flex items-center gap-2"><AtSign size={16} /> Email address</h2>
      <p className="text-sm muted">You sign in with <strong>{email}</strong>. To change it, confirm it is you, then open the link we email to the new address within 1 hour. We tell your current address, and every device is signed out.</p>
      {pending ? (
        <p role="status" className="text-sm">Check the new inbox: open the link we sent to finish the change. Nothing changes until you do.</p>
      ) : (
        <div className="grid sm:grid-cols-2 gap-3 max-w-xl">
          <label><span className="label">New email address</span><input className="input" type="email" autoComplete="email" value={next} onChange={(e) => setNext(e.target.value)} /></label>
          {hasPassword ? (
            <label><span className="label">Current password</span><input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
          ) : codeSent ? (
            <label><span className="label">Code sent to {email}</span><input className="input" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>
          ) : (
            <div className="flex items-end">
              <button className="btn-ghost w-full" disabled={busy} onClick={() => void post('/auth/request-code', { email }).then(() => setCodeSent(true)).catch(fail)}>Email a code to {email}</button>
            </div>
          )}
          <button className="btn-primary sm:col-span-2" disabled={busy || !next.includes('@') || (hasPassword ? !current : code.length !== 6)} onClick={() => void submit()}>
            {busy ? <Spinner /> : null} Send the confirmation link
          </button>
        </div>
      )}
    </section>
  );
}

/** G11: the weekly email with visitors, likes and guestbook signatures. */
function WeeklyEmailCard({ on, onChanged }: { on: boolean; onChanged: () => Promise<void> }) {
  const { toast } = useGame();
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      await patch('/me', { weeklyEmail: !on });
      await onChanged();
      toast({ kind: 'success', title: on ? 'Weekly email turned off' : 'Weekly email turned on' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="surface p-6 space-y-3" aria-label="Email">
      <h2 className="font-semibold">Email</h2>
      <label className="flex items-center gap-3 text-sm cursor-pointer">
        <input type="checkbox" className="size-4 accent-[var(--color-teal)]" checked={on} disabled={busy} onChange={() => void toggle()} />
        Weekly summary of my land (visitors, likes, guestbook) on Mondays
      </label>
    </section>
  );
}
