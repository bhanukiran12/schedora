// Approval before booking (Schedora Private): requests hold a time until a host approves or
// declines, expire when nobody decides, and paid requests ask for payment only after approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idem, publishedEventType, setup, signUp } from './helpers.mjs';

const HOUR = 3600000;

async function approvalType(env, overrides = {}) {
  const host = env.client();
  const { ws } = await signUp(host, 'Expert');
  const type = await publishedEventType(host, ws, { requires_approval: true, approval_hours: 24, ...overrides });
  const base = `/api/public/meet/${ws.slug}/${type.slug}`;
  const slots = (await env.client().get(base + '/slots')).body.slots;
  return { host, ws, type, base, slots };
}
const invitee = (start, extra) => ({ name: 'Meera', email: 'meera@example.com', timezone: 'Asia/Kolkata', start, ...extra });
const tokenFrom = message => message.body.match(/\/meet\/manage\/([A-Za-z0-9_-]+)/)[1];

test('event types store the approval setting and the public page announces it', async () => {
  const env = await setup();
  try {
    const { host, ws, type, base } = await approvalType(env);
    assert.equal(type.requires_approval, true);
    assert.equal(type.approval_hours, 24);
    const summary = (await env.client().get(base)).body;
    assert.equal(summary.requires_approval, true);
    assert.equal(summary.approval_hours, 24);
    assert.equal((await host.patch(`/api/workspaces/${ws.id}/event-types/${type.id}`, { approval_hours: 500 })).body.error.field, 'approval_hours');
    const off = (await host.patch(`/api/workspaces/${ws.id}/event-types/${type.id}`, { requires_approval: false })).body;
    assert.equal(off.requires_approval, false);
    assert.equal((await env.client().get(base)).body.approval_hours, null);
  } finally { await env.close(); }
});

test('a request holds the time, reaches the host inbox and is confirmed on approval', async () => {
  const env = await setup();
  try {
    const { host, ws, base, slots } = await approvalType(env);
    const start = slots[0];
    const created = await env.client().post(base + '/bookings', invitee(start), idem());
    assert.equal(created.status, 201);
    assert.equal(created.body.booking.status, 'pending');
    assert.equal(created.body.booking.approval.status, 'requested');
    assert.equal(created.body.checkout, null);
    assert.ok(created.body.booking.approval.decide_by <= env.clock.now + 24 * HOUR);

    // The time is held: no longer offered, and a second request for it fails.
    assert.ok(!(await env.client().get(base + '/slots')).body.slots.includes(start));
    assert.equal((await env.client().post(base + '/bookings', invitee(start, { email: 'other@example.com' }), idem())).status, 409);

    // The invitee can see and withdraw the request, but not reschedule or pay it.
    const requestToken = created.body.manage_token;
    const view = (await env.client().get(`/api/public/bookings/${requestToken}`)).body;
    assert.equal(view.can_withdraw, true);
    assert.equal(view.can_change, false);
    assert.equal((await env.client().post(`/api/public/bookings/${requestToken}/checkout`)).body.error.code, 'awaiting_approval');
    assert.equal((await env.client().post(`/api/public/bookings/${requestToken}/reschedule`, { start: slots[3] })).body.error.code, 'awaiting_approval');

    await env.app.worker.tick();
    assert.ok(env.sent.some(message => message.subject.startsWith('Request received')));
    assert.ok(env.sent.some(message => message.subject.startsWith('Request to review')));
    assert.ok(!env.sent.some(message => message.subject.startsWith('Confirmed')));

    // Requests are listed apart from upcoming meetings.
    const requests = (await host.get(`/api/workspaces/${ws.id}/bookings?scope=requests`)).body;
    assert.equal(requests.length, 1);
    assert.equal(requests[0].approval_status, 'requested');
    assert.equal((await host.get(`/api/workspaces/${ws.id}/bookings?scope=upcoming`)).body.length, 0);

    const approved = await host.post(`/api/workspaces/${ws.id}/bookings/${requests[0].id}/decision`, { decision: 'approve' });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.booking.status, 'confirmed');
    assert.equal(approved.body.booking.approval.status, 'approved');
    assert.equal((await host.post(`/api/workspaces/${ws.id}/bookings/${requests[0].id}/decision`, { decision: 'approve' })).body.error.code, 'not_requested');

    await env.app.worker.tick();
    const confirmation = env.sent.find(message => message.subject.startsWith('Confirmed'));
    assert.ok(confirmation);
    // Approval issues a new manage link; the request link stops working.
    const fresh = tokenFrom(confirmation);
    assert.notEqual(fresh, requestToken);
    assert.equal((await env.client().get(`/api/public/bookings/${requestToken}`)).status, 404);
    assert.equal((await env.client().get(`/api/public/bookings/${fresh}`)).body.can_change, true);
    assert.equal((await host.get(`/api/workspaces/${ws.id}/bookings?scope=upcoming`)).body.length, 1);
    assert.equal((await host.get(`/api/workspaces/${ws.id}/bookings?scope=requests`)).body.length, 0);
  } finally { await env.close(); }
});

test('declining releases the time and tells the invitee; withdrawing tells the host', async () => {
  const env = await setup();
  try {
    const { host, ws, base, slots } = await approvalType(env);
    const first = (await env.client().post(base + '/bookings', invitee(slots[0]), idem())).body;
    const declined = await host.post(`/api/workspaces/${ws.id}/bookings/${first.booking.id}/decision`, { decision: 'decline', reason: 'I am fully booked that week.' });
    assert.equal(declined.body.booking.status, 'canceled');
    assert.equal(declined.body.booking.approval.status, 'declined');
    assert.ok((await env.client().get(base + '/slots')).body.slots.includes(slots[0]));

    const second = (await env.client().post(base + '/bookings', invitee(slots[1], { email: 'arjun@example.com' }), idem())).body;
    const withdrawn = await env.client().post(`/api/public/bookings/${second.manage_token}/cancel`, { reason: 'Found another time' });
    assert.equal(withdrawn.body.booking.status, 'canceled');
    assert.equal((await host.post(`/api/workspaces/${ws.id}/bookings/${second.booking.id}/decision`, { decision: 'approve' })).body.error.code, 'not_requested');

    await env.app.worker.tick();
    const notAccepted = env.sent.find(message => message.subject.startsWith('Request not accepted'));
    assert.ok(notAccepted && notAccepted.body.includes('I am fully booked that week.'));
    assert.ok(env.sent.some(message => message.subject.startsWith('Request withdrawn')));
    assert.ok(!env.sent.some(message => message.subject.startsWith('Canceled')));
  } finally { await env.close(); }
});

test('a request nobody decides expires and releases the time', async () => {
  const env = await setup();
  try {
    const { host, ws, base, slots } = await approvalType(env, { approval_hours: 2, horizon_days: 30 });
    const later = slots.find(slot => Date.parse(slot) > env.clock.now + 48 * HOUR);
    const created = (await env.client().post(base + '/bookings', invitee(later), idem())).body;
    assert.equal(created.booking.approval.decide_by, env.clock.now + 2 * HOUR);
    env.clock.now += 2 * HOUR + 60000;
    await env.app.worker.tick();
    const decision = await host.post(`/api/workspaces/${ws.id}/bookings/${created.booking.id}/decision`, { decision: 'approve' });
    assert.equal(decision.status, 409);
    assert.ok(['not_requested', 'request_expired'].includes(decision.body.error.code));
    assert.ok(env.sent.some(message => message.subject.startsWith('Request not confirmed')));
    assert.ok((await env.client().get(base + '/slots')).body.slots.includes(later));
  } finally { await env.close(); }
});

test('paid requests are paid only after approval, within the payment window', async () => {
  const env = await setup();
  try {
    const { host, ws, base, slots } = await approvalType(env, { price_cents: 500000, currency: 'inr', horizon_days: 30 });
    const later = slots.find(slot => Date.parse(slot) > env.clock.now + 48 * HOUR);
    const created = (await env.client().post(base + '/bookings', invitee(later), idem())).body;
    assert.equal(created.checkout, null);
    assert.equal(created.booking.payment, null);
    assert.equal(created.booking.approval.amount_cents, 500000);
    // Simulated payment cannot confirm a request that has not been accepted.
    assert.equal((await env.client().post(`/api/public/bookings/${created.manage_token}/test-pay`)).body.result, 'awaiting_approval');

    const approved = (await host.post(`/api/workspaces/${ws.id}/bookings/${created.booking.id}/decision`, { decision: 'approve' })).body.booking;
    assert.equal(approved.status, 'pending');
    assert.equal(approved.payment.status, 'pending');
    assert.equal(approved.payment.hold_expires_at, env.clock.now + 12 * HOUR);

    await env.app.worker.tick();
    const payEmail = env.sent.find(message => message.subject.startsWith('Accepted: complete payment'));
    assert.ok(payEmail);
    const token = tokenFrom(payEmail);
    assert.equal((await env.client().post(`/api/public/bookings/${token}/test-pay`)).body.result, 'confirmed');
    assert.equal((await env.client().get(`/api/public/bookings/${token}`)).body.booking.status, 'confirmed');
  } finally { await env.close(); }
});

test('only hosts of the meeting or administrators decide, and host bookings skip approval', async () => {
  const env = await setup();
  try {
    const { host, ws, type, base, slots } = await approvalType(env);
    const created = (await env.client().post(base + '/bookings', invitee(slots[0]), idem())).body;
    const outsider = env.client();
    await signUp(outsider, 'Outsider');
    assert.equal((await outsider.post(`/api/workspaces/${ws.id}/bookings/${created.booking.id}/decision`, { decision: 'approve' })).status, 404);
    assert.equal((await host.post(`/api/workspaces/${ws.id}/bookings/${created.booking.id}/decision`, { decision: 'maybe' })).body.error.field, 'decision');

    const direct = await host.post(`/api/workspaces/${ws.id}/bookings`, { event_type_id: type.id, ...invitee(slots[2], { email: 'vip@example.com' }) });
    assert.equal(direct.status, 201);
    assert.equal(direct.body.booking.status, 'confirmed');
    assert.equal(direct.body.booking.approval, null);
  } finally { await env.close(); }
});
