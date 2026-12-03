'use client';

import Link from 'next/link';
import { useState } from 'react';
import { MailCheck } from 'lucide-react';
import { PageShell } from '@/components/site-chrome';
import { useSession } from '@/components/providers';
import { Spinner } from '@/components/ui';
import { ApiError, post } from '@/lib/api';
import { useOneTimeToken } from '../token';

/**
 * Change email, last step (3 Dec 2026 email audit). Confirming needs a press of the button, never just opening the
 * link, so mail scanners that open links can't use it up. Every device is signed out afterwards.
 */
export default function ConfirmEmailPage() {
  const { token, ready } = useOneTimeToken();
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <PageShell>
      <div id="main" className="max-w-md mx-auto py-16 px-4">
        <h1 className="font-display text-3xl font-bold flex items-center gap-2"><MailCheck size={24} /> Confirm your new email</h1>
        {!ready ? (
          <Spinner />
        ) : done ? (
          <div className="mt-6 space-y-4" role="status" data-testid="email-changed">
            <p>{done}</p>
            <Link className="btn-primary" href="/login">Sign in</Link>
          </div>
        ) : !token ? (
          <p className="mt-6">This link is incomplete. Open it again from the email, or change your email again in <Link className="underline" href="/dashboard/settings">Settings</Link>.</p>
        ) : (
          <div className="mt-6 space-y-4">
            <p className="muted text-sm">Press the button to start using this address for your account. Every device signed in to the account will be signed out, and you sign in again with the new address.</p>
            {error && <p className="text-sm text-[var(--color-coral)]">{error}</p>}
            <button
              className="btn-primary w-full"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setError(null);
                post<{ message: string }>('/auth/email-change/confirm', { token })
                  .then(async (r) => {
                    setDone(r.message);
                    await refresh().catch(() => undefined);
                  })
                  .catch((err) => setError(err instanceof ApiError ? err.message : 'That did not work.'))
                  .finally(() => setBusy(false));
              }}
            >
              {busy ? <Spinner /> : <MailCheck size={16} />} Confirm my new email address
            </button>
          </div>
        )}
      </div>
    </PageShell>
  );
}
