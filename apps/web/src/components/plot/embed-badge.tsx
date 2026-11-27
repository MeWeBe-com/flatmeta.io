'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { SITE_URL } from '@/lib/config';
import { useGame } from '../providers';

/** The HTML a plot owner pastes into their own website: the "Find us on FlatMeta" badge, linking to the plot page. */
export function badgeSnippet(slug: string): string {
  const page = `${SITE_URL}/p/${slug}?utm_source=badge&utm_medium=embed`;
  return `<a href="${page}" rel="noopener"><img src="${SITE_URL}/p/${slug}/badge.svg" alt="Find us on FlatMeta" width="180" height="40"></a>`;
}

/** "Embed on your website": shown on the plot page to the people who can edit the plot (the page knows: plot.canEdit). */
export function EmbedBadge({ slug }: { slug: string }) {
  const { toast } = useGame();
  const [copied, setCopied] = useState(false);
  const snippet = badgeSnippet(slug);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast({ kind: 'success', title: 'Code copied' });
    } catch {
      toast({ kind: 'error', title: 'Could not copy. Select the code and copy it.' });
    }
  };
  return (
    <section className="surface p-4 space-y-3" aria-labelledby="embed-badge-title" data-testid="embed-badge">
      <div>
        <h2 id="embed-badge-title" className="font-semibold">Embed on your website</h2>
        <p className="text-xs muted mt-1">Add this badge to your own site so visitors can find you on FlatMeta. Only people who can edit this plot see this box.</p>
      </div>
      <img src={`/p/${slug}/badge.svg`} alt="Find us on FlatMeta" width={180} height={40} loading="lazy" />
      <textarea className="input w-full text-xs font-mono resize-none" rows={4} value={snippet} readOnly aria-label="Badge code to paste into your website" onFocus={(e) => e.currentTarget.select()} />
      <button className="btn-ghost btn-sm" onClick={() => void copy()}>
        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy code'}
      </button>
    </section>
  );
}
