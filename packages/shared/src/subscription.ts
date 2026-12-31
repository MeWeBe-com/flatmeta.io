/**
 * UK subscription contract rules (from 1 January 2027): the key terms of a plan, in Aku's approved wording (31 Dec
 * 2026). The same words appear before payment (/pricing, the Upgrade to Plus dialog, the line under Stripe's
 * Subscribe button) and in the email after payment. Fixed wording: only the plan's own price goes in.
 */
export type SubscriptionInterval = 'month' | 'year';

/** $48, $4, $24.17: whole dollars without cents. */
export function dollars(cents: number): string {
  const c = Math.round(cents);
  return c % 100 === 0 ? `$${c / 100}` : `$${(c / 100).toFixed(2)}`;
}

/** Where a person cancels online: Settings links to Plan and billing, whose button is "Manage or cancel plan". */
export const CANCEL_PATH_LABEL = 'Settings > Plan and billing (Manage or cancel plan)';

export function subscriptionTerms(interval: SubscriptionInterval, priceCents: number): string {
  if (interval === 'year') {
    const price = dollars(priceCents);
    return `${price} every year (the same as ${dollars(priceCents / 12)} a month). Renews automatically each year until you cancel. The least you will pay is ${price}. Cancel online any time in ${CANCEL_PATH_LABEL}. You have 14 days from the start, and again after each yearly renewal, to cancel for a full refund. We email you twice before each renewal.`;
  }
  return `${dollars(priceCents)} every month. Renews automatically each month until you cancel. Cancel online any time. You have 14 days to cancel for a full refund. We remind you about every six months.`;
}
