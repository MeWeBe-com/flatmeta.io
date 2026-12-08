import { and, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db, schema } from '../db/client.js';
import { hashToken, safeEqual } from '../lib/crypto.js';
import { uniqueVisitors } from '../lib/visitors.js';
import { sendEmail } from '../email/index.js';
import type { EmailContent } from '../email/templates.js';

/**
 * Weekly owner email (G11): visitors, likes and guestbook signatures per plot over the last week, with a nudge to
 * share. Mondays, through the email queue (Resend), with a one-click unsubscribe (link and List-Unsubscribe header).
 * 8 Dec 2026 (Aku): never sent when every figure is zero (weekHasActivity); only plots with activity are listed; it
 * names the workspace (the FlatMeta account's @handle, letters, digits and _ only) and has one next action: share.
 */
export const unsubscribeToken = (userId: string) => hashToken(`weekly-email:${userId}`).slice(0, 32);
export const verifyUnsubscribe = (userId: string, token: string) => safeEqual(unsubscribeToken(userId), token);
export const unsubscribeUrl = (userId: string) => `${config.API_URL}/v1/email/unsubscribe?u=${userId}&t=${unsubscribeToken(userId)}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface PlotWeek { title: string; slug: string; visitors: number; likes: number; signatures: number }

/** The week's figures: visitors, new likes and guestbook signatures, all counted over the last seven days. */
export const weekTotals = (plots: PlotWeek[]) => plots.reduce((t, p) => ({ visitors: t.visitors + p.visitors, likes: t.likes + p.likes, signatures: t.signatures + p.signatures }), { visitors: 0, likes: 0, signatures: 0 });
/** False when every figure is zero: then no email is sent. */
export const weekHasActivity = (plots: PlotWeek[]) => plots.some((p) => p.visitors > 0 || p.likes > 0 || p.signatures > 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function digestEmail(_name: string, handle: string, plots: PlotWeek[], unsub: string): EmailContent {
  const t = weekTotals(plots);
  const figures = [t.visitors && plural(t.visitors, 'visitor'), t.likes && plural(t.likes, 'new like'), t.signatures && plural(t.signatures, 'guestbook signature')].filter(Boolean).join(', ');
  const workspace = `@${handle}`; // usernames are letters, digits and _ only (routes/me.ts), so they cannot carry a link
  const subject = `${config.APP_NAME} ${workspace}: ${figures} this week`;
  const share = `${config.APP_URL}/@${handle}`;
  // Fixed wording (3 Dec 2026 email audit): no display name and no plot titles, which owners type. Plots are numbered
  // and linked to their page on this site.
  const lines = plots.map((p, i) => `• Plot ${i + 1} (${config.APP_URL}/p/${p.slug}): ${p.visitors} visitor${p.visitors === 1 ? '' : 's'}, ${p.likes} like${p.likes === 1 ? '' : 's'}, ${p.signatures} guestbook signature${p.signatures === 1 ? '' : 's'}`);
  const text = ['Hi,', '', `Here is the week for your ${config.APP_NAME} account ${workspace}: ${figures}.`, '', ...lines, '', `Next step: share your land to get more visitors: ${share}`, '', `Unsubscribe from this weekly email: ${unsub}`].join('\n');
  const rows = plots
    .map((p, i) => `<tr><td style="padding:8px 0;border-bottom:1px solid #26305A"><a href="${esc(`${config.APP_URL}/p/${p.slug}`)}" style="color:#FFFFFF;font-weight:600;text-decoration:none">Plot ${i + 1}</a><div style="font-size:13px;color:#C9D1EA">${p.visitors} visitors · ${p.likes} likes · ${p.signatures} signatures</div></td></tr>`)
    .join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#0B1020;font-family:Inter,Segoe UI,Arial,sans-serif;color:#E8ECF8"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;width:100%;background:#141B33;border-radius:20px;padding:32px">
<tr><td style="font-size:20px;font-weight:700;color:#2DE2C4">◆ ${esc(config.APP_NAME)}</td></tr>
<tr><td style="padding-top:16px;font-size:18px;font-weight:600;color:#FFFFFF">Your week on ${esc(config.APP_NAME)} ${esc(workspace)}</td></tr>
<tr><td style="padding-top:6px;font-size:14px;color:#C9D1EA">${esc(figures)}</td></tr>
<tr><td style="padding-top:12px"><table role="presentation" width="100%">${rows}</table></td></tr>
<tr><td style="padding-top:22px"><a href="${esc(share)}" style="display:inline-block;background:#2DE2C4;color:#0B1020;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:999px">Share my land</a></td></tr>
<tr><td style="padding-top:20px;font-size:12px;color:#7C86A8">You get this because you own land on ${esc(config.APP_NAME)}. <a href="${esc(unsub)}" style="color:#7C86A8">Unsubscribe</a></td></tr>
</table></td></tr></table></body></html>`;
  return { type: 'weekly_digest', subject, text, html };
}

/** Sends this week's digests (worker job). Each owner at most once every 6 days; batches of `batch`. */
export async function sendWeeklyDigests(opts: { batch?: number; now?: Date; userIds?: string[] } = {}) {
  const { batch = 300, now = new Date() } = opts;
  const since = new Date(now.getTime() - 6 * 86400_000);
  const weekAgo = new Date(now.getTime() - 7 * 86400_000);
  const owners = await db
    .selectDistinct({ id: schema.users.id, email: schema.users.email, name: schema.users.displayName, handle: schema.users.username })
    .from(schema.users)
    .innerJoin(schema.plots, eq(schema.plots.ownerUserId, schema.users.id))
    .where(
      and(
        eq(schema.users.weeklyEmail, true),
        isNull(schema.users.bannedAt),
        or(isNull(schema.users.weeklyEmailSentAt), lt(schema.users.weeklyEmailSentAt, since)),
        eq(schema.plots.status, 'active'),
        isNotNull(schema.plots.publishedAt),
        opts.userIds ? inArray(schema.users.id, opts.userIds) : undefined,
      ),
    )
    .limit(batch);
  let sent = 0;
  let empty = 0;
  for (const o of owners) {
    // Claim the send first so two workers never email twice.
    const [claimed] = await db
      .update(schema.users)
      .set({ weeklyEmailSentAt: now })
      .where(and(eq(schema.users.id, o.id), or(isNull(schema.users.weeklyEmailSentAt), lt(schema.users.weeklyEmailSentAt, since))))
      .returning({ id: schema.users.id });
    if (!claimed) continue;
    const plots = await db
      .select({ id: schema.plots.id, title: schema.plots.title, slug: schema.plots.slug })
      .from(schema.plots)
      .where(and(eq(schema.plots.ownerUserId, o.id), eq(schema.plots.status, 'active'), isNotNull(schema.plots.publishedAt)))
      .limit(10);
    if (!plots.length) continue;
    const sigs = await db
      .select({ plotId: schema.guestbookEntries.plotId, n: sql<number>`count(*)::int` })
      .from(schema.guestbookEntries)
      .where(and(inArray(schema.guestbookEntries.plotId, plots.map((p) => p.id)), gte(schema.guestbookEntries.createdAt, weekAgo), isNull(schema.guestbookEntries.deletedAt)))
      .groupBy(schema.guestbookEntries.plotId);
    const sigMap = new Map(sigs.map((s) => [s.plotId, s.n]));
    // Likes given this week (not the plot's all-time total), so every figure in the email is a weekly one.
    const likes = await db
      .select({ plotId: schema.plotLikes.plotId, n: sql<number>`count(*)::int` })
      .from(schema.plotLikes)
      .where(and(inArray(schema.plotLikes.plotId, plots.map((p) => p.id)), gte(schema.plotLikes.createdAt, weekAgo)))
      .groupBy(schema.plotLikes.plotId);
    const likeMap = new Map(likes.map((l) => [l.plotId, l.n]));
    const all: PlotWeek[] = [];
    for (const p of plots) all.push({ title: p.title, slug: p.slug, visitors: (await uniqueVisitors(p.id).catch(() => ({ week: 0 }))).week, likes: likeMap.get(p.id) ?? 0, signatures: sigMap.get(p.id) ?? 0 });
    // Nothing happened this week: no email (the claim above stands, so the owner is looked at again next week).
    if (!weekHasActivity(all)) {
      empty++;
      continue;
    }
    const week = all.filter((p) => p.visitors > 0 || p.likes > 0 || p.signatures > 0);
    const unsub = unsubscribeUrl(o.id);
    await sendEmail(o.email, digestEmail(o.name, o.handle, week, unsub), {
      idempotencyKey: `weekly:${o.id}:${now.toISOString().slice(0, 10)}`,
      headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    sent++;
  }
  return { owners: owners.length, sent, skippedEmpty: empty };
}

export async function unsubscribeWeekly(userId: string) {
  await db.update(schema.users).set({ weeklyEmail: false }).where(eq(schema.users.id, userId));
}
