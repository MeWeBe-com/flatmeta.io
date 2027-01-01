const Stripe = require('stripe');
const stripe = new Stripe('sk_test_local_proof_placeholder');
const BASE = 'http://localhost:8080', API = 'http://127.0.0.1:3201';
const SECRET = 'whsec_local_proof_placeholder';
(async () => {
  const email = 'proof-buyer@example.test';
  const rc = await (await fetch(`${BASE}/api/v1/auth/request-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })).json();
  const vr = await fetch(`${BASE}/api/v1/auth/verify-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code: rc.devCode }) });
  const cookie = vr.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const me = await (await fetch(`${BASE}/api/v1/me`, { headers: { cookie } })).json();
  const userId = me.user.id;
  const subId = `sub_proof_${Date.now()}`;
  const start = Math.floor(Date.now() / 1000), end = start + 365 * 86400;
  const sub = (extra) => ({ id: subId, object: 'subscription', status: 'active', cancel_at_period_end: false, created: start,
    metadata: { venture: 'flatmeta', plan: 'plus', interval: 'year', userId, orgId: '' },
    items: { data: [{ id: 'si_proof', current_period_start: start, current_period_end: end, price: { id: 'price_flatmeta_plus_year', lookup_key: 'flatmeta_plus_year', unit_amount: 4800, recurring: { interval: 'year' } } }] }, ...extra });
  const send = async (type, obj) => {
    const payload = JSON.stringify({ id: `evt_proof_${type}_${Date.now()}`, object: 'event', type, livemode: false, created: Math.floor(Date.now() / 1000), data: { object: obj } });
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
    const r = await fetch(`${API}/v1/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': header }, body: payload });
    console.log(type, r.status, await r.text());
  };
  await send('customer.subscription.created', sub({}));
  await new Promise((r) => setTimeout(r, 1500));
  await send('customer.subscription.updated', sub({ cancel_at_period_end: true, cancel_at: end, canceled_at: Math.floor(Date.now() / 1000) }));
  const plan = (await (await fetch(`${BASE}/api/v1/me`, { headers: { cookie } })).json()).user.plan;
  console.log('user plan after events:', plan);
})();
