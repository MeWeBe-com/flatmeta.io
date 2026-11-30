'use client';
import { useState } from 'react';
import { ApiError, post } from '@/lib/api';
import { Spinner } from '@/components/ui';

export function TestCheckoutButton({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await post<{ url: string }>(`/billing/test-checkout/${token}`, {});
      window.location.assign(url);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the test payment. Try again in a minute.');
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <button type="button" className="btn-primary btn-lg w-full" disabled={busy} onClick={() => void go()}>
        {busy && <Spinner />} Pay 1.00 USD (live test)
      </button>
      {error && <p className="text-sm text-[var(--color-coral)]" role="alert">{error}</p>}
    </div>
  );
}
