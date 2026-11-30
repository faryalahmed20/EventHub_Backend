const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ quiet: true });
const target = process.env.TEST_DATABASE_URL;
if (!target) throw new Error('TEST_DATABASE_URL is required; tests never fall back to DATABASE_URL');
const url = new URL(target);
const original = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
if (!/^postgres(ql)?:$/.test(url.protocol) || !decodeURIComponent(url.pathname).endsWith('_test') || (original && decodeURIComponent(original.pathname) === decodeURIComponent(url.pathname)) || process.env.ALLOW_TEST_DB_RESET !== 'true') throw new Error('Refusing database reset: use a distinct *_test database and ALLOW_TEST_DB_RESET=true');
Object.assign(process.env, { DATABASE_URL: target, NODE_ENV: 'test', JWT_SECRET: 'integration-only-secret-0123456789abcdef', BCRYPT_ROUNDS: '10', LOG_LEVEL: 'silent', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025', SMTP_FROM: 'test@example.com', PASSWORD_RESET_URL: 'http://localhost/reset', CORS_ORIGINS: 'http://localhost:3000' });
const request = require('supertest');
const app = require('../src/app');
const { db, User, Event, TicketType, Booking, BookingItem, Ticket, Notification, RefreshToken, PasswordResetToken, Category } = require('../src/db');
const { mailer } = require('../src/auth');
const migration = require('../migrations/202611250001-initial');
const api = request(app);
const base = '/api/v1';
let user, other, organizer, outsider, category;
const call = (method, path, session, body, key) => {
  let req = api[method](base + path);
  if (session) req = req.set('Authorization', `Bearer ${session.accessToken}`);
  if (key) req = req.set('Idempotency-Key', key);
  return body === undefined ? req : req.send(body);
};
async function register(role = 'USER') {
  const email = `${randomUUID()}@example.com`;
  const response = await call('post', '/auth/register', null, { fullName: 'Integration User', email, password: 'SecurePassword!123', role });
  assert.equal(response.status, 201, JSON.stringify(response.body)); return { ...response.body.data, email };
}
async function fixture(capacity = 5, publish = true) {
  const body = { title: 'Integration event', description: 'Talks and workshops in Karachi', categoryId: category.id, venueName: 'Expo Centre', address: 'University Road', city: 'Karachi', startsAt: new Date(Date.now() + 86400000 * 10).toISOString(), endsAt: new Date(Date.now() + 86400000 * 10 + 3600000).toISOString(), timezone: 'Asia/Karachi', ticketTypes: [{ name: 'General', price: '100.25', capacity }, { name: 'VIP', price: '250.50', capacity: 5 }] };
  const response = await call('post', '/organizer/events', organizer, body); assert.equal(response.status, 201, JSON.stringify(response.body));
  const event = response.body.data;
  if (publish) assert.equal((await call('post', `/organizer/events/${event.id}/publish`, organizer)).status, 200);
  return event;
}
const payload = (event, quantity = 1) => ({ eventId: event.id, items: [{ ticketTypeId: event.ticketTypes.find(t => t.name === 'General').id, quantity }] });
before(async () => {
  await db.authenticate();
  await migration.down(db.getQueryInterface());
  await migration.up(db.getQueryInterface());
  category = await Category.create({ name: 'Tech', slug: 'tech' });
  user = await register(); other = await register(); organizer = await register('ORGANIZER'); outsider = await register('ORGANIZER');
});
after(async () => { await db.close(); mailer.close(); });

test('health, validation, CORS and consistent error envelopes', async () => {
  assert.equal((await call('get', '/health')).body.data.status, 'ok');
  assert.equal((await call('get', '/ready')).body.data.status, 'ready');
  assert.equal((await call('get', '/categories')).body.data[0].slug, 'tech');
  assert.equal((await call('get', '/events?limit=101')).status, 400);
  assert.equal((await call('get', '/events/not-a-uuid')).status, 400);
  const missing = await call('get', '/does-not-exist'); assert.equal(missing.status, 404); assert.ok(missing.body.requestId); assert.equal(missing.body.success, false);
  assert.equal((await api.get(base + '/health').set('Origin', 'https://evil.example')).status, 403);
  assert.equal((await api.post(base + '/auth/login').set('Content-Type', 'application/json').send('{')).status, 400);
});
test('normalized registration, role-aware login, profile and no secret leakage', async () => {
  const email = `UPPER-${randomUUID()}@EXAMPLE.COM`;
  const r = await call('post', '/auth/register', null, { fullName: ' Test ', email: ` ${email} `, password: 'SecurePassword!123', role: 'USER' });
  assert.equal(r.status, 201); assert.equal(r.body.data.user.email, email.toLowerCase()); assert.equal(r.body.data.user.passwordHash, undefined);
  assert.equal((await call('post', '/auth/register', null, { fullName: 'Test', email: email.toLowerCase(), password: 'SecurePassword!123', role: 'USER' })).status, 409);
  assert.equal((await call('post', '/auth/login', null, { email, password: 'SecurePassword!123', role: 'ORGANIZER' })).status, 401);
  const login = await call('post', '/auth/login', null, { email, password: 'SecurePassword!123', role: 'USER' }); assert.equal(login.status, 200);
  assert.equal((await call('get', '/auth/me', login.body.data)).status, 200);
  assert.equal((await call('patch', '/users/me', login.body.data, { fullName: 'Changed', phone: '+923001234567' })).body.data.fullName, 'Changed');
  assert.equal((await call('patch', '/users/me', login.body.data, { role: 'ORGANIZER' })).status, 400);
  assert.equal((await call('get', '/users/me', login.body.data)).body.data.phone, '+923001234567');
  assert.equal((await call('get', '/users/me')).status, 401);
});
test('refresh rotation stores hashes; reuse revokes family including new access token', async () => {
  const session = await register();
  const next = await call('post', '/auth/refresh', null, { refreshToken: session.refreshToken }); assert.equal(next.status, 200);
  assert.notEqual(next.body.data.refreshToken, session.refreshToken);
  const rows = await RefreshToken.findAll({ where: { userId: session.user.id } }); assert.equal(rows.length, 2); assert.ok(rows.every(r => r.tokenHash !== session.refreshToken));
  assert.equal((await call('post', '/auth/refresh', null, { refreshToken: session.refreshToken })).status, 401);
  assert.equal((await call('get', '/auth/me', next.body.data)).status, 401);
  const concurrent = await register();
  const responses = await Promise.all([1, 2].map(() => call('post', '/auth/refresh', null, { refreshToken: concurrent.refreshToken })));
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 401]);
  assert.equal((await call('get', '/auth/me', responses.find(r => r.status === 200).body.data)).status, 401);
});
test('logout, password update, reset single use and session revocation', async () => {
  const session = await register();
  assert.equal((await call('patch', '/users/me/password', session, { currentPassword: 'wrong', newPassword: 'NewPassword!123' })).status, 401);
  assert.equal((await call('patch', '/users/me/password', session, { currentPassword: 'SecurePassword!123', newPassword: 'NewPassword!123' })).status, 200);
  assert.equal((await call('get', '/auth/me', session)).status, 401);
  const login = (await call('post', '/auth/login', null, { email: session.email, password: 'NewPassword!123', role: 'USER' })).body.data;
  let email;
  const old = mailer.sendMail; mailer.sendMail = async message => { email = message; };
  try {
    const existing = await call('post', '/auth/forgot-password', null, { email: session.email });
    const unknown = await call('post', '/auth/forgot-password', null, { email: 'unknown@example.com' });
    assert.deepEqual(existing.body, unknown.body); assert.equal(email.to, session.email);
    const token = new URL(email.text.match(/http:\/\/\S+/)[0]).searchParams.get('token');
    assert.notEqual((await PasswordResetToken.findOne({ where: { userId: session.user.id } })).tokenHash, token);
    assert.equal((await call('post', '/auth/reset-password', null, { token, password: 'ResetPassword!123' })).status, 200);
    assert.equal((await call('post', '/auth/reset-password', null, { token, password: 'ResetPassword!123' })).status, 400);
    assert.equal((await call('get', '/auth/me', login)).status, 401);
  } finally { mailer.sendMail = old; }
  const final = (await call('post', '/auth/login', null, { email: session.email, password: 'ResetPassword!123', role: 'USER' })).body.data;
  for (let i = 0; i < 2; i++) assert.equal((await call('post', '/auth/logout', null, { refreshToken: final.refreshToken })).status, 200);
  assert.equal((await call('get', '/auth/me', final)).status, 401);
});
test('organizer ownership, draft visibility, publication and filtered search', async () => {
  const event = await fixture(5, false);
  assert.equal((await call('get', `/events/${event.id}`)).status, 404);
  assert.equal((await call('get', `/organizer/events/${event.id}`, outsider)).status, 404);
  assert.equal((await call('patch', `/organizer/events/${event.id}`, outsider, { title: 'Hijack' })).status, 404);
  assert.equal((await call('get', '/organizer/events', user)).status, 403);
  assert.equal((await call('post', `/organizer/events/${event.id}/publish`, user)).status, 403);
  assert.equal((await call('patch', `/organizer/events/${event.id}`, organizer, { title: 'Searchable Unique Conference' })).status, 200);
  assert.equal((await call('post', `/organizer/events/${event.id}/publish`, organizer)).status, 200);
  const search = await call('get', `/events?search=Searchable&city=Karachi&category=${category.id}&minPrice=100.00&maxPrice=101.00&sort=priceAsc&limit=1`);
  assert.equal(search.status, 200, JSON.stringify(search.body)); assert.equal(search.body.pagination.total, 1); assert.equal(search.body.data[0].startingPrice, '100.25');
  assert.equal((await call('get', `/events/${event.id}/ticket-types`)).body.data.length, 2);
  assert.equal((await call('delete', `/organizer/events/${event.id}`, organizer)).status, 409);
  const draft = await fixture(0, false);
  for (const type of draft.ticketTypes) assert.equal((await call('delete', `/organizer/events/${draft.id}/ticket-types/${type.id}`, organizer)).status, 200);
  assert.equal((await call('post', `/organizer/events/${draft.id}/publish`, organizer)).status, 409);
  assert.equal((await call('post', `/organizer/events/${draft.id}/ticket-types`, organizer, { name: 'General', price: '0.00', capacity: 2 })).status, 201);
  assert.equal((await call('delete', `/organizer/events/${draft.id}`, organizer)).status, 200);
});
test('quote, exact totals, individual tickets, ownership and server-controlled values', async () => {
  const event = await fixture(); const body = { eventId: event.id, items: event.ticketTypes.map(t => ({ ticketTypeId: t.id, quantity: 2 })) };
  const quote = await call('post', '/bookings/quote', user, body);
  assert.equal(quote.status, 200); assert.equal(quote.body.data.totalAmount, '701.50'); assert.equal(quote.body.data.paymentRequired, false);
  assert.equal((await call('post', '/bookings/quote', user, { eventId: event.id.toUpperCase(), items: body.items.map(i => ({ ...i, ticketTypeId: i.ticketTypeId.toUpperCase() })) })).status, 200);
  assert.equal((await TicketType.findByPk(body.items[0].ticketTypeId)).soldQuantity, 0);
  assert.equal((await call('post', '/bookings', user, body)).status, 400);
  assert.equal((await call('post', '/bookings', organizer, body, randomUUID())).status, 403);
  assert.equal((await call('post', '/bookings', user, { ...body, totalAmount: '0.00' }, randomUUID())).status, 400);
  const result = await call('post', '/bookings', user, body, randomUUID()); assert.equal(result.status, 201, JSON.stringify(result.body));
  const b = result.body.data; assert.equal(b.totalAmount, '701.50'); assert.equal(b.paymentStatus, 'UNPAID'); assert.equal(b.paymentRequired, false); assert.equal(b.items.flatMap(i => i.tickets).length, 4);
  assert.equal((await call('get', `/bookings/${b.id}`, other)).status, 404);
  assert.equal((await call('get', `/bookings/${b.id}/tickets`, other)).status, 404);
  const tickets = await call('get', `/bookings/${b.id}/tickets`, user); const ticket = tickets.body.data[0]; assert.equal(JSON.parse(ticket.qrPayload).ticketCode, ticket.ticketCode);
  assert.equal((await call('get', `/tickets/${ticket.id}`, other)).status, 404); assert.equal((await call('get', `/tickets/${ticket.id}`, user)).status, 200);
  assert.ok((await call('get', '/bookings?period=upcoming', user)).body.pagination.total >= 1);
  const stats = (await call('get', `/organizer/events/${event.id}/stats`, organizer)).body.data; assert.equal(stats.reservedValue, '701.50'); assert.equal(stats.collectedRevenue, '0.00');
  assert.equal((await call('get', `/organizer/events/${event.id}/bookings`, organizer)).body.data[0].items[0].tickets, undefined);
  const type = event.ticketTypes[0];
  assert.equal((await call('patch', `/organizer/events/${event.id}/ticket-types/${type.id}`, organizer, { capacity: 1 })).status, 409);
  assert.equal((await call('patch', `/organizer/events/${event.id}/ticket-types/${type.id}`, organizer, { price: '999.99' })).status, 200);
  assert.equal((await call('get', `/bookings/${b.id}`, user)).body.data.totalAmount, '701.50');
  assert.equal((await call('patch', `/organizer/events/${event.id}`, organizer, { title: 'Renamed after booking' })).status, 200);
  assert.equal((await call('patch', `/organizer/events/${event.id}`, organizer, {})).status, 400);
  assert.equal((await call('patch', `/organizer/events/${event.id}`, organizer, { startsAt: new Date(Date.now() + 86400000).toISOString() })).status, 409);
});
test('parallel idempotent retries produce exactly one booking and notification', async () => {
  const event = await fixture(); const key = randomUUID(); const body = payload(event, 2);
  const replies = await Promise.all(Array.from({ length: 6 }, () => call('post', '/bookings', user, body, key)));
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 200, 200, 200, 200, 201]);
  assert.equal(new Set(replies.map(r => r.body.data.id)).size, 1);
  assert.equal(await Booking.count({ where: { eventId: event.id } }), 1);
  assert.equal((await TicketType.findByPk(body.items[0].ticketTypeId)).soldQuantity, 2);
  assert.equal(await Notification.count({ where: { userId: user.user.id, type: 'BOOKING_CONFIRMED', data: { eventId: event.id } } }), 1);
  assert.equal((await call('post', '/bookings', user, payload(event, 1), key)).status, 409);
  const reversed = await fixture(); const mixed = { eventId: reversed.id, items: reversed.ticketTypes.map(t => ({ ticketTypeId: t.id, quantity: 1 })) }; const k = randomUUID();
  assert.equal((await call('post', '/bookings', user, mixed, k)).status, 201);
  assert.equal((await call('post', '/bookings', user, { ...mixed, items: [...mixed.items].reverse() }, k)).status, 200);
});
test('different users race for the last ticket without overselling', async () => {
  const event = await fixture(1); const body = payload(event);
  const replies = await Promise.all([user, other].map(u => call('post', '/bookings', u, body, randomUUID())));
  assert.deepEqual(replies.map(r => r.status).sort(), [201, 409]);
  assert.equal((await TicketType.findByPk(body.items[0].ticketTypeId)).soldQuantity, 1);
  assert.equal(await Booking.count({ where: { eventId: event.id } }), 1);
  assert.equal(await BookingItem.count({ where: { ticketTypeId: body.items[0].ticketTypeId } }), 1);
});
test('invalid quantities, wrong-event types, inactive types and atomic failure', async () => {
  const event = await fixture(1); const second = await fixture();
  assert.equal((await call('post', '/bookings/quote', user, payload(event, 0))).status, 400);
  assert.equal((await call('post', '/bookings/quote', user, { eventId: event.id, items: payload(second).items })).status, 400);
  const body = { eventId: event.id, items: event.ticketTypes.map(t => ({ ticketTypeId: t.id, quantity: 2 })) };
  assert.equal((await call('post', '/bookings', user, body, randomUUID())).status, 409);
  assert.equal(await Booking.count({ where: { eventId: event.id } }), 0);
  assert.ok((await TicketType.findAll({ where: { eventId: event.id } })).every(t => t.soldQuantity === 0));
  const t = event.ticketTypes[0]; await call('patch', `/organizer/events/${event.id}/ticket-types/${t.id}`, organizer, { isActive: false });
  assert.equal((await call('patch', `/organizer/events/${event.id}/ticket-types/${t.id}`, organizer, { price: '150.00' })).body.data.isActive, false);
  assert.equal((await call('patch', `/organizer/events/${event.id}/ticket-types/${t.id}`, organizer, {})).status, 400);
  assert.equal((await call('post', '/bookings/quote', user, { eventId: event.id, items: [{ ticketTypeId: t.id, quantity: 1 }] })).status, 400);
});
test('repeat and concurrent cancellations restore inventory once, preserve history, and reject late cancellation', async () => {
  const event = await fixture(3); const key = randomUUID(); const body = payload(event, 2);
  const b = (await call('post', '/bookings', user, body, key)).body.data;
  const responses = await Promise.all(Array.from({ length: 4 }, () => call('post', `/bookings/${b.id}/cancel`, user)));
  assert.ok(responses.every(r => r.status === 200)); assert.equal((await TicketType.findByPk(body.items[0].ticketTypeId)).soldQuantity, 0);
  assert.ok((await call('get', `/bookings/${b.id}/tickets`, user)).body.data.every(t => t.status === 'CANCELLED' && t.qrPayload === null));
  const replay = (await call('post', '/bookings', user, body, key)).body.data; assert.equal(replay.status, 'CANCELLED'); assert.equal(replay.bookingReference, b.bookingReference); assert.equal(replay.totalAmount, '200.50');
  assert.equal(await Notification.count({ where: { type: 'BOOKING_CANCELLED', data: { bookingId: b.id } } }), 1);
  const late = (await call('post', '/bookings', user, body, randomUUID())).body.data;
  await Event.update({ startsAt: new Date(Date.now() - 1000) }, { where: { id: event.id } });
  assert.equal((await call('post', `/bookings/${late.id}/cancel`, user)).status, 409);
});
test('organizer event cancellation races safely with user cancellation and new bookings', async () => {
  const event = await fixture(5); const body = payload(event, 2);
  const a = (await call('post', '/bookings', user, body, randomUUID())).body.data;
  const b = (await call('post', '/bookings', other, body, randomUUID())).body.data;
  const responses = await Promise.all([call('post', `/organizer/events/${event.id}/cancel`, organizer), call('post', `/bookings/${a.id}/cancel`, user), call('post', '/bookings', other, payload(event), randomUUID())]);
  assert.equal(responses[0].status, 200); assert.equal(responses[1].status, 200); assert.ok([201, 404].includes(responses[2].status));
  assert.equal((await call('post', `/organizer/events/${event.id}/cancel`, organizer)).status, 200);
  assert.equal((await TicketType.findByPk(body.items[0].ticketTypeId)).soldQuantity, 0);
  assert.ok((await Booking.findAll({ where: { eventId: event.id } })).every(b => b.status === 'CANCELLED'));
  assert.equal((await call('get', `/bookings/${b.id}`, other)).body.data.status, 'CANCELLED');
  assert.equal((await call('get', `/events/${event.id}`)).status, 404);
});
test('notifications are private and read operations are idempotent', async () => {
  const list = await call('get', '/notifications?unread=true', user); assert.equal(list.status, 200); assert.ok(list.body.data.length);
  const n = list.body.data[0]; assert.equal((await call('patch', `/notifications/${n.id}/read`, other)).status, 404);
  const first = await call('patch', `/notifications/${n.id}/read`, user); const second = await call('patch', `/notifications/${n.id}/read`, user); assert.equal(first.body.data.readAt, second.body.data.readAt);
  assert.ok((await call('get', '/notifications/unread-count', user)).body.data.unreadCount >= 0);
  assert.equal((await call('patch', '/notifications/read-all', user)).status, 200);
  assert.equal((await call('get', '/notifications/unread-count', user)).body.data.unreadCount, 0);
});
test('database constraints reject invalid inventory and negative money', async () => {
  const event = await fixture(3); const t = event.ticketTypes[0];
  await assert.rejects(TicketType.update({ soldQuantity: 4 }, { where: { id: t.id } }));
  await assert.rejects(TicketType.update({ soldQuantity: -1 }, { where: { id: t.id } }));
  await assert.rejects(TicketType.update({ price: '-1.00' }, { where: { id: t.id } }));
  assert.equal((await TicketType.findByPk(t.id)).soldQuantity, 0);
});
test('late transaction failure rolls back booking, tickets, inventory and notification', async () => {
  const event = await fixture(3); const body = payload(event, 2); const key = randomUUID();
  const beforeTickets = await Ticket.count(); const originalCreate = Notification.create;
  Notification.create = async () => { throw new Error('Injected notification failure containing a secret'); };
  try {
    const failed = await call('post', '/bookings', user, body, key);
    assert.equal(failed.status, 500); assert.equal(failed.body.error.code, 'INTERNAL_ERROR'); assert.ok(!JSON.stringify(failed.body).includes('secret'));
  } finally { Notification.create = originalCreate; }
  assert.equal(await Booking.count({ where: { eventId: event.id } }), 0);
  assert.equal(await BookingItem.count({ where: { ticketTypeId: body.items[0].ticketTypeId } }), 0);
  assert.equal(await Ticket.count(), beforeTickets);
  assert.equal((await TicketType.findByPk(body.items[0].ticketTypeId)).soldQuantity, 0);
  assert.equal((await call('post', '/bookings', user, body, key)).status, 201);
});
test('expired tokens and inactive accounts are rejected; date range compares instants', async () => {
  const session = await register();
  await RefreshToken.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { userId: session.user.id } });
  assert.equal((await call('post', '/auth/refresh', null, { refreshToken: session.refreshToken })).status, 401);
  const active = await register(); await User.update({ isActive: false }, { where: { id: active.user.id } });
  assert.equal((await call('get', '/auth/me', active)).status, 401);
  assert.equal((await call('post', '/auth/login', null, { email: active.email, password: 'SecurePassword!123', role: 'USER' })).status, 401);
  assert.equal((await call('get', '/events?dateFrom=2030-01-01T09%3A00%3A00-05%3A00&dateTo=2030-01-01T10%3A00%3A00%2B05%3A00')).status, 400);
});
