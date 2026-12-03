'use client';

import Link from 'next/link';
import { useState } from 'react';
import { KeyRound, Mail } from 'lucide-react';
import { PageShell } from '@/components/site-chrome';
import { Spinner } from '@/components/ui';
import { ApiError, post } from '@/lib/api';
import { useOneTimeToken } from '../token';

/**
 * Forgot password (3 Dec 2026 email audit). Without a token: ask for the email address; the answer never says whether
 * an account uses it. With the token from the email: choose a new password; every device is signed out.
 */
export default function ResetPasswordPage() {
  const { token, ready } = useOneTimeToken();
  return (
    <PageShell>
      <div id="main" className="max-w-md mx-auto py-16 px-4">
        <h1 className="font-display text-3xl font-bold flex items-center gap-2"><KeyRound size={24} /> Reset your password</h1>
        {!ready ? <Spinner /> : token ? <NewPassword token={token} /> : <AskForLink />}
      </div>
    </PageShell>
  );
}

function AskForLink() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (done) {
    return (
      <div className="mt-6 space-y-4" role="status" data-testid="reset-sent">
        <p>{done}</p>
        <p className="text-sm muted">No email? Check spam, or sign in with an emailed code instead: it always works.</p>
        <Link className="btn-ghost" href="/login">Back to sign in</Link>
      </div>
    );
  }
  return (
    <form
      className="mt-6 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        post<{ message: string }>('/auth/password-reset', { email })
          .then((r) => setDone(r.message))
          .catch((err) => setError(err instanceof ApiError ? err.message : 'That did not work. Try again in a minute.'))
          .finally(() => setBusy(false));
      }}
    >
      <p className="muted text-sm">Enter the email address of your account. If it has one, we email a link that works once, for 1 hour.</p>
      <label className="label" htmlFor="rp-email">Email</label>
      <input id="rp-email" type="email" required autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
      {error && <p className="text-sm text-[var(--color-coral)]">{error}</p>}
      <button className="btn-primary w-full" disabled={busy || !email}>{busy ? <Spinner /> : <Mail size={16} />} Email me a reset link</button>
      <p className="text-xs muted">You can also sign in with a code we email you, no password needed.</p>
    </form>
  );
}

function NewPassword({ token }: { token: string }) {
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (done) {
    return (
      <div className="mt-6 space-y-4" role="status" data-testid="reset-done">
        <p>{done}</p>
        <Link className="btn-primary" href="/login">Sign in</Link>
      </div>
    );
  }
  const mismatch = again.length > 0 && pw !== again;
  return (
    <form
      className="mt-6 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (pw !== again) return;
        setBusy(true);
        setError(null);
        post<{ message: string }>('/auth/password-reset/confirm', { token, password: pw })
          .then((r) => setDone(r.message))
          .catch((err) => setError(err instanceof ApiError ? err.message : 'That did not work.'))
          .finally(() => setBusy(false));
      }}
    >
      <p className="muted text-sm">Choose a new password of at least 10 characters. Every device signed in to your account will be signed out.</p>
      <label className="label" htmlFor="rp-new">New password</label>
      <input id="rp-new" type="password" required minLength={10} autoComplete="new-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} />
      <label className="label" htmlFor="rp-again">New password again</label>
      <input id="rp-again" type="password" required minLength={10} autoComplete="new-password" className="input" value={again} onChange={(e) => setAgain(e.target.value)} />
      {mismatch && <p className="text-sm text-[var(--color-coral)]">The two passwords are different.</p>}
      {error && (
        <p className="text-sm text-[var(--color-coral)]">
          {error} <Link className="underline" href="/login/reset-password">Ask for a new link</Link>
        </p>
      )}
      <button className="btn-primary w-full" disabled={busy || pw.length < 10 || pw !== again}>{busy ? <Spinner /> : <KeyRound size={16} />} Set new password</button>
    </form>
  );
}
