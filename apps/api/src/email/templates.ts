import { config, paidCheckout } from '../config.js';
import { subscriptionTerms } from '@flatmeta/shared';

/** One free-land rule everywhere: with paid checkout on, $1 a square with the first square free (pricing.ts, Y3.0);
 * before payments open, the FREE_LAND_CELLS allowance. Matches /pricing and the terms. Fixed wording only. */
function freeLandSentence(freeCells: number): string {
  return paidCheckout()
    ? 'Your first square of land is free. After that, land is $1 a square.'
    : `Your first ${freeCells} squares of the world map are free.`;
}

/** Every outgoing email has a type: it becomes a Resend tag and decides the queue priority. */
export type EmailType =
  | 'sign_in_code'
  | 'claim_code'
  | 'org_invite'
  | 'clan_invite'
  | 'listing_sold'
  | 'listing_purchased'
  | 'listing_refund'
  | 'payout_sent'
  | 'payout_failed'
  | 'payment_failed'
  | 'subscription_started'
  | 'subscription_cancelled'
  | 'admin_refund_due'
  | 'claim_approved'
  | 'claim_rejected'
  | 'landmark_ready'
  | 'takedown_result'
  | 'admin_claim_review'
  | 'admin_claim_lead'
  | 'admin_takedown'
  | 'weekly_digest'
  | 'welcome'
  | 'activation'
  | 'admin_company_digest'
  | 'password_reset'
  | 'password_changed'
  | 'email_change_confirm'
  | 'email_change_taken'
  | 'email_changed'
  | 'notice';

export interface EmailContent {
  type: EmailType;
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: config.CURRENCY.toUpperCase() }).format(cents / 100);
const url = (path: string) => `${config.APP_URL}${path}`;

interface Block {
  title: string;
  paragraphs: string[]; // plain text; escaped for HTML
  code?: string;
  button?: { label: string; path: string };
  footnote?: string;
}

/** One layout for every email: dark card, optional big code, optional button. Text and HTML come from the same blocks. */
function render(type: EmailType, subject: string, b: Block): EmailContent {
  const link = b.button ? url(b.button.path) : null;
  const text = [b.title, '', ...b.paragraphs.flatMap((p) => [p, '']), ...(b.code ? [b.code, ''] : []), ...(link ? [`${b.button!.label}: ${link}`, ''] : []), ...(b.footnote ? [b.footnote, ''] : []), `${config.APP_NAME} · ${config.APP_URL}`]
    .join('\n')
    .trim();
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#0B1020;font-family:Inter,Segoe UI,Arial,sans-serif;color:#E8ECF8">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;width:100%;background:#141B33;border-radius:20px;padding:32px">
<tr><td style="font-size:20px;font-weight:700;color:#2DE2C4">◆ ${esc(config.APP_NAME)}</td></tr>
<tr><td style="padding-top:16px;font-size:18px;font-weight:600;color:#FFFFFF">${esc(b.title)}</td></tr>
${b.paragraphs.map((p) => `<tr><td style="padding-top:12px;font-size:15px;line-height:1.6;color:#C9D1EA">${esc(p).replace(/\n/g, '<br>')}</td></tr>`).join('\n')}
${b.code ? `<tr><td style="padding:18px 0 4px;font-size:34px;letter-spacing:8px;font-weight:700;color:#FFC94D">${esc(b.code)}</td></tr>` : ''}
${link ? `<tr><td style="padding-top:22px"><a href="${esc(link)}" style="display:inline-block;background:#2DE2C4;color:#0B1020;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:999px">${esc(b.button!.label)}</a></td></tr>` : ''}
${b.footnote ? `<tr><td style="padding-top:20px;font-size:12px;line-height:1.5;color:#7C86A8">${esc(b.footnote)}</td></tr>` : ''}
</table><p style="font-size:12px;color:#7C86A8">${esc(config.APP_NAME)} · the world map you can own a piece of</p></td></tr></table></body></html>`;
  return { type, subject, text, html };
}

const IGNORE = "If you didn't ask for this, you can ignore this email.";
const PLAN_LABELS: Record<string, string> = { plus: 'Plus', business: 'Business', brand: 'Brand' };

/**
 * 1 Dec 2026 (Aku's rule): an email that goes to an address someone typed into a form (sign-in, invites, claims,
 * removal requests) uses FIXED wording only: no name, organisation, message or anything else a visitor typed. The
 * person sees the details after signing in. Emails to staff (admin*) and to an account holder about their own
 * account (payments, payouts, their own plots) may carry their own data.
 */
export const templates = {
  signInCode: (code: string) =>
    render('sign_in_code', `${code} is your ${config.APP_NAME} code`, { title: `Your ${config.APP_NAME} sign-in code`, paragraphs: ['Use this code to sign in:'], code, footnote: `It expires in 15 minutes. ${IGNORE}` }),

  claimCode: (code: string) =>
    render('claim_code', `${code} is your ${config.APP_NAME} verification code`, { title: `Verify your work email on ${config.APP_NAME}`, paragraphs: ['Use this code to confirm that this email address is yours:'], code, footnote: `It expires in 15 minutes. ${IGNORE}` }),

  orgInvite: (token: string) =>
    render('org_invite', `You're invited to an organisation on ${config.APP_NAME}`, {
      title: `You're invited to an organisation on ${config.APP_NAME}`,
      paragraphs: [`Someone invited this email address to help manage an organisation on ${config.APP_NAME}. Sign in with this address to see which organisation it is, then accept or ignore the invite.`],
      button: { label: 'See the invite', path: `/dashboard/orgs?invite=${encodeURIComponent(token)}` },
      footnote: `The link works for 14 days. ${IGNORE}`,
    }),

  clanInvite: () =>
    render('clan_invite', `You're invited to a clan on ${config.APP_NAME}`, {
      title: `You're invited to a clan on ${config.APP_NAME}`,
      paragraphs: ['A player invited you to their clan. Clans pool XP, share a private chat and climb the clan leaderboard together. Sign in to see the clan and accept or ignore the invite.'],
      button: { label: 'See the invite', path: '/clans' },
    }),

  listingSold: (_plot: { slug: string }, priceCents: number, feeCents: number) =>
    render('listing_sold', `You sold a plot for ${money(priceCents)}`, {
      title: 'Your plot was sold',
      paragraphs: [`Your plot sold for ${money(priceCents)}. After the ${money(feeCents)} platform fee, ${money(priceCents - feeCents)} was added to your balance.`, 'Payouts go out automatically once your payout account is set up in Billing.'],
      button: { label: 'Open Billing', path: '/dashboard/billing' },
    }),

  listingPurchased: (plot: { slug: string }, priceCents: number) =>
    render('listing_purchased', `Your new plot on ${config.APP_NAME} is yours`, {
      title: 'You bought a plot',
      paragraphs: [`Payment of ${money(priceCents)} received. The plot and everything on it is now yours to design.`],
      button: { label: 'Open your plot', path: `/p/${plot.slug}` },
    }),

  listingRefund: (reason: string, amountCents: number) =>
    render('listing_refund', `Refund: ${money(amountCents)}`, {
      title: 'Your purchase was refunded',
      paragraphs: [reason, `We refunded the full ${money(amountCents)} to your payment method. It usually appears within 5 to 10 days.`],
    }),

  paymentFailed: (plan: string, portalPath: string) => {
    const name = PLAN_LABELS[plan] ?? 'paid';
    return render('payment_failed', `Payment failed: update your card for your ${config.APP_NAME} ${name} plan`, {
      title: 'Payment failed: please update your card',
      paragraphs: [`The latest payment for your ${config.APP_NAME} ${name} plan didn’t go through. Stripe will retry automatically over the next few days, and your plan stays active meanwhile.`, 'Update your card to keep your plan features.'],
      button: { label: 'Update my card', path: portalPath },
      footnote: 'We never ask for card details by email. The button opens Billing on our site, which hands you to Stripe.',
    });
  },

  // UK subscription rules (31 Dec 2026): the key terms again after payment, in the words shown before it.
  subscriptionStarted: (plan: string, interval: 'month' | 'year', priceCents: number, managePath: string) => {
    const name = PLAN_LABELS[plan] ?? 'paid';
    return render('subscription_started', `Your ${config.APP_NAME} ${name} plan has started`, {
      title: `Welcome to ${name}`,
      paragraphs: [`Thank you. Your ${config.APP_NAME} ${name} plan is active. These are its terms:`, subscriptionTerms(interval, priceCents), 'You can find these terms, and cancel online, on the Plan and billing page.'],
      button: { label: 'Manage or cancel plan', path: managePath },
      footnote: `Sold by ${config.COMPANY_NAME} (${config.COMPANY_COUNTRY}). Keep this email as your record of the plan.`,
    });
  },

  // GOV.UK guidance: confirm an online cancellation in writing, with the date the plan ends.
  subscriptionCancelled: (plan: string, endsOn: string, ended: boolean, refundDue: boolean, managePath: string) => {
    const name = PLAN_LABELS[plan] ?? 'paid';
    return render('subscription_cancelled', `Your ${config.APP_NAME} ${name} plan is cancelled`, {
      title: 'Your cancellation is confirmed',
      paragraphs: [
        ended ? `Your ${config.APP_NAME} ${name} plan is cancelled and ended on ${endsOn}.` : `Your ${config.APP_NAME} ${name} plan is cancelled. It stays active until ${endsOn}, and it will not renew.`,
        refundDue
          ? 'You cancelled within 14 days, so you get a full refund. It goes back to the card you paid with within 14 days.'
          : 'You will not be charged again for this plan.',
      ],
      button: { label: 'Plan and billing', path: managePath },
    });
  },

  payoutSent: (amountCents: number) =>
    render('payout_sent', `Payout of ${money(amountCents)} is on its way`, {
      title: 'Payout sent',
      paragraphs: [`We sent ${money(amountCents)} from your marketplace balance to your payout account.`],
      button: { label: 'See your balance', path: '/dashboard/billing' },
    }),

  payoutFailed: (amountCents: number) =>
    render('payout_failed', 'Action needed: your payout could not be sent', {
      title: 'Payout failed',
      paragraphs: [`We couldn't send ${money(amountCents)} to your payout account. Please check your payout details in Billing; we will retry automatically.`],
      button: { label: 'Open Billing', path: '/dashboard/billing' },
    }),

  claimApproved: (plotSlug: string, requestId: string) =>
    render('claim_approved', `Your ${config.APP_NAME} claim is approved`, {
      title: 'Claim approved',
      paragraphs: ['We verified your claim. You can now complete the Landmark claim and take over the showcase plot.'],
      button: { label: 'Complete the claim', path: `/claim/${plotSlug}?request=${requestId}` },
    }),

  claimRejected: (note: string | null) =>
    render('claim_rejected', `About your ${config.APP_NAME} claim`, {
      title: 'We could not verify your claim',
      // The note is written by our staff, never by the visitor.
      paragraphs: ["We couldn't confirm that you represent the organisation you named.", ...(note ? [`Note from our team: ${note}`] : []), 'Reply to this email if you can share more details.'],
    }),

  landmarkReady: (plot: { slug: string }) =>
    render('landmark_ready', `Your ${config.APP_NAME} Landmark is live`, {
      title: 'Your Landmark is live',
      paragraphs: ['The Landmark now belongs to your organisation, with three months of the Brand plan included. Make it yours with the Plot Designer.'],
      button: { label: 'Edit your Landmark', path: `/p/${plot.slug}` },
    }),

  takedownResult: (removed: boolean) =>
    render('takedown_result', `Your ${config.APP_NAME} removal request`, {
      title: removed ? 'The plot was removed' : 'We kept the plot online',
      paragraphs: [removed ? 'We have removed the showcase plot you reported. Thank you for letting us know.' : 'We reviewed your request and kept the plot online. Reply to this email if you would like to discuss it.'],
    }),

  adminClaimReview: (..._details: unknown[]) =>
    render('admin_claim_review', '[Admin] A showcase claim needs manual review', {
      title: 'A showcase claim needs manual review',
      paragraphs: ["Someone wants to claim a showcase plot, and their email domain doesn't match the organisation's website. The details are on the claims page."],
      button: { label: 'Review claims', path: '/admin/claims' },
    }),

  adminClaimLead: (..._details: unknown[]) =>
    render('admin_claim_lead', '[Admin] A verified Landmark lead is waiting', {
      title: 'A brand verified its showcase claim',
      paragraphs: ['Someone verified their work email for a showcase plot. Paid checkout is off, so the claim is waiting as a lead: contact them, or enable payments and they can complete it from the claim page. The details are on the claims page.'],
      button: { label: 'Open claims', path: '/admin/claims' },
    }),

  adminTakedown: (..._details: unknown[]) =>
    render('admin_takedown', '[Admin] A showcase removal was requested', {
      title: 'A showcase removal was requested',
      paragraphs: ['Someone asked us to remove a showcase plot. Their name, address and message are on the requests page. Please handle it within 48 hours.'],
      button: { label: 'Review requests', path: '/admin/claims' },
    }),

  // A subscriber cancelled inside the 14-day window: someone refunds the latest payment in Stripe (not automatic yet).
  adminRefundDue: (plan: string) =>
    render('admin_refund_due', `[Admin] Refund due: a ${PLAN_LABELS[plan] ?? 'paid'} subscriber cancelled within 14 days`, {
      title: 'A full refund is due',
      paragraphs: [`A ${PLAN_LABELS[plan] ?? 'paid'} subscriber cancelled within 14 days of the start or of a yearly renewal. We told them they get a full refund within 14 days. Please refund their latest payment in Stripe (Payments → the payment → Refund).`],
      button: { label: 'Open the orders page', path: '/admin/orders' },
    }),

  adminCompanyDigest: (day: string, lines: { added: string[]; claims: string[]; removals: string[] }) =>
    render('admin_company_digest', `[${config.APP_NAME} admin] Company land ${day}: ${lines.added.length} added, ${lines.claims.length} claims, ${lines.removals.length} removal requests`, {
      title: `${config.APP_NAME}: company land on ${day}`,
      paragraphs: [
        `New company plots (${lines.added.length}):\n${lines.added.slice(0, 60).join('\n') || 'none'}${lines.added.length > 60 ? `\n… and ${lines.added.length - 60} more` : ''}`,
        `Claims started or updated (${lines.claims.length}):\n${lines.claims.join('\n') || 'none'}`,
        `Removal requests (${lines.removals.length}, handle within 48 h):\n${lines.removals.join('\n') || 'none'}`,
      ],
      button: { label: 'Open the register', path: '/admin/company-land' },
    }),

  /** R3e: right after sign-up. One next step: claim the free land (or the company page). */
  welcome: (freeCells: number) =>
    render('welcome', `Welcome to ${config.APP_NAME}: your first land is free`, {
      title: `Welcome to ${config.APP_NAME}`,
      paragraphs: [
        `${freeLandSentence(freeCells)} Pick a spot (where you live, work or create), claim it, and it becomes your own page with a cover, links, a gallery and a guestbook.`,
        'Running a business? Add your hours, an offer and booking links, and your page becomes structured data that search engines and AI assistants read. Work for a company? It may already have a reserved landmark: search the companies list.',
        'It takes about three minutes. The Plot Designer can write the first version for you.',
      ],
      button: { label: 'Claim my free land', path: '/?claim' },
      footnote: `See a sample page first: ${config.APP_URL}/demo · Companies on the map: ${config.APP_URL}/brands`,
    }),
  /** R3e: one nudge, 1–7 days after sign-up, only when no land was claimed. Carries the one-click unsubscribe. */
  activation: (freeCells: number, unsubscribe: string) =>
    render('activation', 'Your free land is still waiting', {
      title: 'Your spot on the map is still free',
      paragraphs: [
        `You signed up but haven't claimed land yet. ${freeLandSentence(freeCells)} Once claimed, nobody else can take it.`,
        'Three steps: open the map, drag over the squares you want, then press Claim. Your page is live at once, and you can edit it any time.',
      ],
      button: { label: 'Claim my free land', path: '/?claim' },
      footnote: `This is the only reminder we send. Stop product emails (this and the weekly summary): ${unsubscribe}`,
    }),

  // ── Account security (3 Dec 2026 email audit). Fixed wording: no name, no typed text, no other address. ──

  /** Forgot password: a one-time link, valid for an hour. Sent only when an account exists (the API answers the same either way). */
  passwordReset: (token: string) =>
    render('password_reset', `Reset your ${config.APP_NAME} password`, {
      title: 'Reset your password',
      paragraphs: [`Someone asked to reset the password for the ${config.APP_NAME} account that uses this email address. Press the button to choose a new one. Every device signed in to the account will be signed out.`],
      button: { label: 'Choose a new password', path: `/login/reset-password?token=${encodeURIComponent(token)}` },
      footnote: `The link works once and expires in 1 hour. ${IGNORE} Your password stays the same.`,
    }),

  passwordChanged: () =>
    render('password_changed', `Your ${config.APP_NAME} password was changed`, {
      title: 'Your password was changed',
      paragraphs: [`The password for your ${config.APP_NAME} account was just changed, and other devices were signed out.`, "If this wasn't you, sign in with an emailed code at once, set a new password in Settings, and reply to this email."],
      button: { label: 'Sign in', path: '/login' },
    }),

  /** Change email, step 2: sent to the NEW address. The account's current address is never shown. */
  emailChangeConfirm: (token: string) =>
    render('email_change_confirm', `Confirm your new ${config.APP_NAME} email address`, {
      title: 'Confirm your new email address',
      paragraphs: [`Someone asked to use this email address for their ${config.APP_NAME} account. Press the button to confirm. Every device signed in to the account will be signed out, and you sign in again with this address.`],
      button: { label: 'Confirm this address', path: `/login/confirm-email?token=${encodeURIComponent(token)}` },
      footnote: `The link works once and expires in 1 hour. ${IGNORE} Nothing will change.`,
    }),

  /** Change email to an address that already has an account: nothing changes; that owner is told, in fixed words. */
  emailChangeTaken: () =>
    render('email_change_taken', `Someone tried to use this address on ${config.APP_NAME}`, {
      title: 'This address already has an account',
      paragraphs: [`Someone asked to move another ${config.APP_NAME} account to this email address. This address already has its own account, so nothing changed.`],
      footnote: IGNORE,
    }),

  /** Change email, done: sent to the OLD address. */
  emailChanged: () =>
    render('email_changed', `Your ${config.APP_NAME} email address was changed`, {
      title: 'Your email address was changed',
      paragraphs: [`The ${config.APP_NAME} account that used this address now signs in with a different one, and every device was signed out.`, "If this wasn't you, reply to this email at once so we can lock the account and help you get it back."],
    }),
};
