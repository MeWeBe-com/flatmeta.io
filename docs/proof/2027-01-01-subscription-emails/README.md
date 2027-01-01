# Proof: subscription emails (1 January 2027)

The two UK subscription emails from PR #21, captured as sent by a local FlatMeta build (v2 at a7d4654).

| File | What it shows |
|---|---|
| `1-plan-started-desktop.png`, `-phone.png`, `.eml` | "Your FlatMeta Plus plan has started", sent after payment. It contains Aku's yearly terms, word for word. |
| `2-plan-cancelled-desktop.png`, `-phone.png`, `.eml` | "Your FlatMeta Plus plan is cancelled", with the end date (1 January 2028) and the 14-day full-refund line. |
| `3-admin-refund-due-*.png`, `.eml` | The admin "refund due" email, because the cancellation came within 14 days. |

## How it was run
- **The build:** a local production build of v2 on Postgres and Redis. SMTP went to a local mail catcher (aiosmtpd on port 2525), and each `.eml` is the raw message it received. Each PNG is that message's HTML part, rendered in Chromium.
- **The purchase and cancellation:** a signed-in test buyer (`proof-buyer@example.test`). Two webhook events were posted to the build's real `/v1/stripe/webhook`, in Stripe's test-mode format (`livemode: false`) and signed with a local webhook secret: `customer.subscription.created` (Plus, yearly, $48), then `customer.subscription.updated` with `cancel_at_period_end: true`. The webhook verified both signatures and returned 200. The buyer's plan became Plus, and each email went out once. The script is `proof-run.cjs`.
- **No Stripe account was contacted**, live or test. The key was a placeholder (`sk_test_…`) that never reached Stripe. The emails depend only on those two webhook events, which Stripe sends the same way in test and live mode.
- **"Sold by MeWeBe"** comes from this local build's default company name. Production uses its own `COMPANY_NAME`.
