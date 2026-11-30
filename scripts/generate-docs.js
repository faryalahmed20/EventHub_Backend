/* Route registration and Zod request schemas are the source of truth for this generated contract. */
const fs = require('node:fs');
const path = require('node:path');
for (const [k, v] of Object.entries({ DATABASE_URL: 'postgres://localhost/eventhub_docs', JWT_SECRET: 'docs-only-secret-0123456789abcdef012345', SMTP_HOST: 'localhost', SMTP_FROM: 'docs@example.com', PASSWORD_RESET_URL: 'http://localhost/reset' })) process.env[k] ||= v;
const { z } = require('zod');
const { routeDefinitions } = require('../src/routes');
const { db } = require('../src/db');
const ids = { eventId: '11111111-1111-4111-8111-111111111111', categoryId: '22222222-2222-4222-8222-222222222222', ticketTypeId: '33333333-3333-4333-8333-333333333333', bookingId: '44444444-4444-4444-8444-444444444444', ticketId: '55555555-5555-4555-8555-555555555555', notificationId: '66666666-6666-4666-8666-666666666666', userId: '77777777-7777-4777-8777-777777777777', itemId: '88888888-8888-4888-8888-888888888888' };
const stamp = { createdAt: '2026-11-25T12:00:00.000Z', updatedAt: '2026-11-25T12:00:00.000Z' };
const user = { id: ids.userId, fullName: 'Ayesha Khan', email: 'ayesha@example.com', role: 'USER', phone: null, avatarUrl: null, isActive: true, ...stamp };
const category = { id: ids.categoryId, name: 'Tech', slug: 'tech', ...stamp };
const type = { id: ids.ticketTypeId, eventId: ids.eventId, name: 'General', price: '2000.00', capacity: 100, soldQuantity: 2, isActive: true, availableQuantity: 98, ...stamp };
const eventInput = { categoryId: ids.categoryId, title: 'Karachi Tech Summit', description: 'Talks and community networking.', venueName: 'Expo Centre', address: 'University Road', city: 'Karachi', startsAt: '2030-12-12T09:00:00+05:00', endsAt: '2030-12-12T17:00:00+05:00', timezone: 'Asia/Karachi', currency: 'PKR' };
const event = { id: ids.eventId, organizerId: ids.userId, ...eventInput, imageUrl: null, status: 'PUBLISHED', publishedAt: stamp.createdAt, cancelledAt: null, category, ticketTypes: [type], totalCapacity: 100, soldQuantity: 2, availableQuantity: 98, startingPrice: '2000.00', ...stamp };
const ticket = { id: ids.ticketId, bookingItemId: ids.itemId, ticketCode: 'a'.repeat(64), status: 'VALID', qrPayload: JSON.stringify({ version: 1, ticketId: ids.ticketId, ticketCode: 'a'.repeat(64) }), ...stamp };
const item = { id: ids.itemId, bookingId: ids.bookingId, ticketTypeId: ids.ticketTypeId, ticketTypeName: 'General', quantity: 1, unitPrice: '2000.00', lineTotal: '2000.00', tickets: [ticket], ...stamp };
const eventSnapshot = { ...event }; for (const k of ['category', 'ticketTypes', 'totalCapacity', 'soldQuantity', 'availableQuantity', 'startingPrice']) delete eventSnapshot[k];
const booking = { id: ids.bookingId, bookingReference: 'EHT-ABCDEF0123456789ABCDEF0123456789', userId: ids.userId, eventId: ids.eventId, status: 'CONFIRMED', currency: 'PKR', subtotal: '2000.00', totalAmount: '2000.00', paymentStatus: 'UNPAID', paymentRequired: false, confirmedAt: stamp.createdAt, cancelledAt: null, items: [item], event: eventSnapshot, ...stamp };
const notification = { id: ids.notificationId, userId: ids.userId, type: 'BOOKING_CONFIRMED', title: 'Booking confirmed', message: 'Your reservation is confirmed. Payment remains unpaid.', data: { bookingId: ids.bookingId, eventId: ids.eventId }, readAt: null, ...stamp };
const bookingRequest = { eventId: ids.eventId, items: [{ ticketTypeId: ids.ticketTypeId, quantity: 1 }] };
const bodies = {
  '/auth/register': { fullName: 'Ayesha Khan', email: 'ayesha@example.com', password: 'StrongPassword!123', role: 'USER' },
  '/auth/login': { email: 'ayesha@example.com', password: 'StrongPassword!123', role: 'USER' },
  '/auth/refresh': { refreshToken: 'a'.repeat(64) }, '/auth/logout': { refreshToken: 'a'.repeat(64) },
  '/auth/forgot-password': { email: 'ayesha@example.com' }, '/auth/reset-password': { token: 'a'.repeat(64), password: 'NewPassword!123' },
  '/users/me': { fullName: 'Ayesha Khan', phone: '+923001234567' }, '/users/me/password': { currentPassword: 'StrongPassword!123', newPassword: 'NewPassword!123' },
  '/organizer/events': { ...eventInput, ticketTypes: [{ name: 'General', price: '2000.00', capacity: 100 }, { name: 'VIP', price: '4000.00', capacity: 20 }] },
  '/organizer/events/:eventId': { title: 'Updated Karachi Tech Summit' },
  '/organizer/events/:eventId/ticket-types': { name: 'VIP', price: '4000.00', capacity: 20 },
  '/organizer/events/:eventId/ticket-types/:ticketTypeId': { price: '2500.00', capacity: 120 },
  '/bookings/quote': bookingRequest, '/bookings': bookingRequest
};
const notes = {
  '/auth/register': 'Email is trimmed and lowercased. Password is 10–72 characters and at most 72 UTF-8 bytes. Both roles may self-register. Duplicate normalized email: 409 CONFLICT. Confirm-password is a Flutter-only field.',
  '/auth/login': 'Selected role must match the stored role; wrong role, inactive account, unknown email or bad password: 401 INVALID_CREDENTIALS.',
  '/auth/refresh': 'Refresh tokens are 64 hexadecimal characters. Rotation is single use. Reuse commits revocation of the entire family and returns 401 INVALID_REFRESH_TOKEN. Concurrent refreshes with one token invalidate that session: serialize refresh on the client.',
  '/auth/logout': 'No access token required; possession of the refresh token revokes its family. Unknown tokens and repeated logout succeed.',
  '/auth/forgot-password': 'Always returns the same message for known and unknown email addresses. Latest request invalidates prior reset tokens. SMTP failures are logged without credentials or reset links. Token expires after 30 minutes.',
  '/auth/reset-password': 'Single-use reset token; invalid/expired token: 400 INVALID_RESET_TOKEN. Revokes all access/refresh sessions and pending reset tokens.',
  '/users/me': 'PATCH permits only fullName, phone and avatarUrl; email and role changes are not supported. phone/avatarUrl may be null.',
  '/users/me/password': 'Checks current password, invalidates all sessions and reset tokens. Sign in again after success.',
  '/events': 'Only PUBLISHED events, including past events unless dateFrom is supplied. category is a category UUID, city is case-insensitive exact match, search is literal case-insensitive substring of title/description/venue. Date filters are inclusive startsAt bounds. Price filters/sorts use the minimum active ticket price, including sold-out types. Stable UUID tie-breaker; null prices sort last. Money query values are decimal strings.',
  '/events/:eventId': 'Draft/cancelled/missing event: 404 NOT_FOUND. totalCapacity/soldQuantity include all types; availability and startingPrice use active types. Inactive types have zero availableQuantity.',
  '/events/:eventId/ticket-types': 'Published event required. Inactive types are returned with isActive=false and zero availability; Flutter should disable selection.',
  '/organizer/events': 'Create DRAFT by default. All event fields except imageUrl, currency and ticketTypes are required. Dates must include UTC/offset, end after start, start in future; timezone must be an IANA name. Currency defaults to PKR; uppercase ISO codes supported by Node Intl are accepted, with two-decimal amounts and no conversion. At most General and VIP, unique per event.',
  '/organizer/events/:eventId': 'Ownership failure returns 404. Updates reject started/cancelled events. Once any booking exists, startsAt, endsAt, timezone and currency cannot be patched. DELETE only permits drafts without bookings; otherwise 409 DELETE_FORBIDDEN.',
  '/organizer/events/:eventId/publish': 'Requires valid future schedule, category, complete event fields and at least one active ticket type with capacity > 0. Returns 409 PUBLICATION_REQUIREMENTS if no eligible type. Safe to repeat while event is still future.',
  '/organizer/events/:eventId/cancel': 'One transaction locks event, cancels all confirmed bookings/tickets, restores inventory exactly once and creates one cancellation notification per affected booking. Repeat is safe. Organizer may cancel even after start; user cancellation may not.',
  '/organizer/events/:eventId/ticket-types': 'Only General or VIP; decimal price string 0–99999999.99; integer capacity 0–1000000. Event must be owned, future and not cancelled. Duplicate name: 409 CONFLICT.',
  '/organizer/events/:eventId/ticket-types/:ticketTypeId': 'Capacity cannot drop below soldQuantity (409 CAPACITY_BELOW_SOLD). A published event must retain an active type with positive capacity. Historical prices/names remain unchanged. DELETE rejects any historical booking item (409 HISTORICAL_TICKET_TYPE); use isActive=false instead.',
  '/organizer/events/:eventId/bookings': 'Ownership required. Returns booking/user IDs and item snapshots, but omits individual ticket codes and QR payloads.',
  '/organizer/events/:eventId/stats': 'reservedValue is the total of CONFIRMED bookings. collectedRevenue is always 0.00 because no payment is processed. Inventory is derived from types.',
  '/bookings/quote': 'USER only. One or two distinct ticket types belonging to the same published future event; positive integer quantities, maximum 20 per item and 20 total. Quotes do not reserve inventory. Totals are server calculated, no fees. Insufficient availability: 409 INSUFFICIENT_INVENTORY; wrong/inactive type: 400 INVALID_TICKET_TYPE.',
  '/bookings': 'POST uses the quote validations and requires Idempotency-Key (1–128 ASCII letters/digits/dot/underscore/colon/hyphen). Items are sorted before hashing; duplicate types rejected. Same user/key/body returns the existing booking (200), including cancelled bookings. Different body with same key: 409 IDEMPOTENCY_CONFLICT. First reservation: 201. Concurrent retries serialize before inventory changes. paymentStatus=UNPAID; paymentRequired=false. GET filters status and event startsAt period (upcoming/past).',
  '/bookings/:bookingId': 'Owner only; other users receive 404. Prices and ticket-type names are historical snapshots; event details reflect the current event.',
  '/bookings/:bookingId/tickets': 'Owner only. One ticket per purchased seat; unpredictable ticketCode. Render qrPayload as QR locally. Cancelled tickets return qrPayload=null. No admission/check-in endpoint is included in v1.',
  '/bookings/:bookingId/cancel': 'Owner only, before startsAt. Already-cancelled booking returns unchanged even after start. Transaction cancels tickets, restores stock once and creates notification. Late cancellation: 409 EVENT_STARTED.',
  '/tickets/:ticketId': 'Owner only (through booking item and booking). Cancelled ticket QR payload is null. QR codes identify tickets, not proof of payment.',
  '/notifications': 'Own notifications only. unread=true selects unread; unread=false selects read; omit for both. Booking confirmation/cancellation notifications are transactional; marketing/reminder scheduling is not implemented.',
  '/notifications/:notificationId/read': 'Owner only. Unknown or other-owner notification: 404. Repeats preserve original readAt.',
  '/notifications/read-all': 'Updates only unread notifications belonging to the caller; repeats return updatedCount=0.',
  '/ready': 'Checks database connectivity. Failure: 503 NOT_READY, with no connection details exposed.'
};
function responseData(r) {
  const p = r.path;
  if (p === '/health') return { status: 'ok' }; if (p === '/ready') return { status: 'ready' };
  if (['/auth/register','/auth/login','/auth/refresh'].includes(p)) return { user, accessToken: 'eyJ...access-token', refreshToken: 'a'.repeat(64), tokenType: 'Bearer', expiresIn: 900, refreshExpiresAt: '2026-12-25T12:00:00.000Z' };
  if (p === '/auth/logout') return { message: 'Logged out' };
  if (p === '/auth/forgot-password') return { message: 'If the account exists, a password reset email will be sent' };
  if (p === '/auth/reset-password') return { message: 'Password reset; sign in again' };
  if (p === '/users/me/password') return { message: 'Password updated; sign in again' };
  if (p === '/auth/me' || p === '/users/me') return user;
  if (p === '/categories') return [category];
  if (p.endsWith('/stats')) return { eventId: ids.eventId, currency: 'PKR', totalBookings: 1, confirmedBookings: 1, cancelledBookings: 0, reservedValue: '2000.00', collectedRevenue: '0.00', paymentRequired: false, totalCapacity: 100, soldQuantity: 1, availableQuantity: 99 };
  if (p === '/bookings/quote') return { eventId: ids.eventId, currency: 'PKR', items: [{ ticketTypeId: ids.ticketTypeId, ticketTypeName: 'General', quantity: 1, unitPrice: '2000.00', lineTotal: '2000.00' }], subtotal: '2000.00', totalAmount: '2000.00', paymentStatus: 'UNPAID', paymentRequired: false, reservesInventory: false };
  if (p.endsWith('/tickets')) return [ticket]; if (p.startsWith('/tickets/')) return { ...ticket, bookingId: ids.bookingId, ticketTypeName: 'General' };
  if (p.startsWith('/bookings') || p.endsWith('/bookings')) {
    const result = structuredClone(booking);
    if (p.startsWith('/organizer')) for (const i of result.items) delete i.tickets;
    if (p.endsWith('/cancel')) { result.status = 'CANCELLED'; result.cancelledAt = stamp.createdAt; for (const i of result.items) for (const t of i.tickets) { t.status = 'CANCELLED'; t.qrPayload = null; } }
    if (r.idempotency) result.idempotentReplay = false;
    return r.paginated ? [result] : result;
  }
  if (p === '/notifications/unread-count') return { unreadCount: 1 };
  if (p === '/notifications/read-all') return { updatedCount: 1 };
  if (p === '/notifications') return [notification]; if (p.startsWith('/notifications/')) return { ...notification, readAt: stamp.createdAt };
  if (r.method === 'delete') return { message: p.includes('ticket-types') ? 'Ticket type deleted' : 'Draft deleted' };
  if (p.includes('/ticket-types')) return r.method === 'get' ? [type] : type;
  const result = structuredClone(event);
  if (r.method === 'post' && p === '/organizer/events') { result.status = 'DRAFT'; result.publishedAt = null; result.soldQuantity = 0; result.availableQuantity = 100; result.ticketTypes[0].soldQuantity = 0; result.ticketTypes[0].availableQuantity = 100; }
  if (p.endsWith('/cancel')) { result.status = 'CANCELLED'; result.cancelledAt = stamp.createdAt; }
  return r.paginated ? [result] : result;
}
function jsonSchema(schema) { const result = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }); delete result.$schema; return result; }
function responseSchema(value, key = '') {
  if (key === 'qrPayload') return { type: ['string', 'null'], description: 'JSON to encode as QR; null when cancelled' };
  if (value === null) return { type: ['string', 'null'] };
  if (Array.isArray(value)) return { type: 'array', items: value.length ? responseSchema(value[0]) : {} };
  if (typeof value === 'object') return { type: 'object', properties: Object.fromEntries(Object.entries(value).map(([k,v]) => [k, responseSchema(v,k)])), required: Object.keys(value) };
  if (typeof value === 'string' && ['price','startingPrice','unitPrice','lineTotal','subtotal','totalAmount','reservedValue','collectedRevenue'].includes(key)) return { type: ['string', ...(key === 'startingPrice' ? ['null'] : [])], pattern: '^\\d+\\.\\d{2}$', description: 'Decimal money string; never a floating-point JSON number' };
  return { type: typeof value === 'number' ? 'integer' : typeof value };
}
const errorExample = { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request validation failed', details: [{ path: 'field', message: 'Invalid value' }] }, requestId: 'request-uuid' };
const spec = { openapi: '3.1.0', info: { title: 'EventHub API', version: '1.0.0', description: 'Reservation-only API. Money is decimal strings in the event currency (default PKR). No payment processing. UTC timestamps; camelCase JSON. See README for transaction and session semantics.' }, servers: [{ url: 'http://localhost:5000/api/v1' }], components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }, schemas: { Error: { type: 'object', required: ['success','error','requestId'], properties: { success: { const: false }, error: { type: 'object', required: ['code','message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } } } } } }, requestId: { type: 'string' } } } } }, paths: {} };
let md = '# EventHub API route reference\n\nGenerated by `npm run docs` from the registered routes and Zod request schemas. Base URL: `http://localhost:5000/api/v1`.\n\nAll requests/responses use JSON. Protected routes require `Authorization: Bearer <accessToken>`. `AUTHENTICATED` means either role with ownership where specified. UUID path parameters are required. Unknown body/query fields are rejected; no-body endpoints accept an empty body or `{}` only. Date strings require an explicit offset/UTC. Money is a decimal string, returned with two places. All list pagination defaults to page=1, limit=20 (max 100); event/booking/notification lists return pagination; category and ticket arrays are bounded by their resource.\n\nCommon errors: 400 validation/malformed JSON, 401 missing/expired/revoked authentication, 403 wrong role or CORS origin, 404 missing/unowned resource, 409 conflict, 413 body over 64 KB, 429 auth rate limit, 500 unexpected error, 503 retryable database contention/readiness. Errors never expose SQL or credentials. Request IDs are in errors and `X-Request-Id`. Rate limits: auth 100/IP/15 minutes; forgot/reset additionally 10/IP/hour.\n\nCurl examples use Bash syntax. Replace example UUIDs with actual IDs and `ACCESS_TOKEN` with an access token. On PowerShell use `curl.exe` and PowerShell quoting, or `Invoke-RestMethod`. Example dates are illustrative; choose future dates. Examples show representative resources, not seed IDs.\n\n';
for (const r of routeDefinitions) {
  const pathParams = [...r.path.matchAll(/:(\w+)/g)].map(m => m[1]);
  const parameters = pathParams.map(name => ({ name, in: 'path', required: true, schema: { type: 'string', format: 'uuid' }, example: ids[name] }));
  const query = r.query ? jsonSchema(r.query) : null;
  if (query) for (const [name, schema] of Object.entries(query.properties)) parameters.push({ name, in: 'query', required: false, schema });
  if (r.idempotency) parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9._:-]+$' }, example: 'checkout-unique-001' });
  const exampleBody = r.body ? bodies[r.path] : undefined;
  if (r.body && !r.body.safeParse(exampleBody).success) throw new Error(`Invalid documented body: ${r.method} ${r.path}`);
  const response = { success: true, data: responseData(r), ...(r.paginated ? { pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } } : {}) };
  const status = r.status || 200;
  const responses = { [status]: { description: 'Success', content: { 'application/json': { schema: responseSchema(response), example: response } } } };
  if (r.idempotency) responses[200] = { description: 'Matching idempotency replay (current booking state)', content: { 'application/json': { schema: responseSchema(response), example: { success: true, data: { ...response.data, idempotentReplay: true } } } } };
  for (const [code, description] of Object.entries({ 400: 'Invalid request', 401: 'Invalid credentials or session', 403: 'Forbidden role or origin', 404: 'Resource missing or not owned', 409: 'State, inventory or uniqueness conflict', 413: 'Body too large', 429: 'Auth rate limit exceeded', 500: 'Internal error', 503: 'Unavailable; retry safely' })) responses[code] = { description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' }, example: { success: false, error: { code: ({ 400:'VALIDATION_ERROR',401:'UNAUTHORIZED',403:'FORBIDDEN',404:'NOT_FOUND',409:'CONFLICT',413:'PAYLOAD_TOO_LARGE',429:'RATE_LIMITED',500:'INTERNAL_ERROR',503:'RETRY_REQUEST' })[code], message: description }, requestId: 'request-uuid' } } } };
  const op = { operationId: r.method + r.path.replace(/[:/\-]/g, '_'), summary: r.purpose, description: `Role: ${r.role}. ${notes[r.path] || ''}`, tags: [r.path.split('/')[1]], security: r.role === 'PUBLIC' ? [] : [{ bearerAuth: [] }], parameters, responses };
  if (r.body) op.requestBody = { required: true, content: { 'application/json': { schema: jsonSchema(r.body), example: exampleBody } } };
  const openPath = r.path.replace(/:(\w+)/g, '{$1}'); (spec.paths[openPath] ||= {})[r.method] = op;
  const curlPath = r.path.replace(/:(\w+)/g, (_, name) => ids[name]);
  const curl = [`curl -X ${r.method.toUpperCase()} 'http://localhost:5000/api/v1${curlPath}${r.paginated ? '?page=1&limit=20' : ''}'`, ...(r.role !== 'PUBLIC' ? ["-H 'Authorization: Bearer ACCESS_TOKEN'"] : []), ...(r.idempotency ? ["-H 'Idempotency-Key: checkout-unique-001'"] : []), ...(r.body ? ["-H 'Content-Type: application/json'", `--data '${JSON.stringify(exampleBody)}'`] : [])].join(' \\\n  ');
  md += `## ${r.method.toUpperCase()} /api/v1${r.path}\n\n${r.purpose}.\n\n- **Role:** ${r.role}\n- **Headers:** ${r.role !== 'PUBLIC' ? 'Authorization: Bearer token. ' : 'No access token required. '}${r.body ? 'Content-Type: application/json. ' : ''}${r.idempotency ? 'Idempotency-Key required.' : ''}\n- **Params:** ${pathParams.length ? pathParams.map(p => p + ' (required UUID)').join(', ') : 'None.'}\n- **Query:** ${query ? Object.keys(query.properties).join(', ') + ' (optional; schema below).' : 'None.'}\n- **Body:** ${r.body ? 'Required JSON; example and validation schema below.' : 'None.'}\n\n**Validation and behavior:** ${notes[r.path] || 'Standard authentication, ownership and request validation apply.'}\n\n`;
  if (query) md += `Query validation:\n\n\`\`\`json\n${JSON.stringify(query,null,2)}\n\`\`\`\n\n`;
  if (r.body) md += `Body validation (additional business rules above):\n\n\`\`\`json\n${JSON.stringify(jsonSchema(r.body),null,2)}\n\`\`\`\n\n`;
  md += `Success (${status}${r.idempotency ? '; 200 for replay with idempotentReplay=true' : ''}):\n\n\`\`\`json\n${JSON.stringify(response,null,2)}\n\`\`\`\n\nError example (400; see common errors and route-specific rules above):\n\n\`\`\`json\n${JSON.stringify(errorExample,null,2)}\n\`\`\`\n\nCurl${r.body ? ' with request body' : ''}:\n\n\`\`\`bash\n${curl}\n\`\`\`\n\n`;
}
const root = path.resolve(__dirname, '..');
fs.writeFileSync(path.join(root, 'ROUTES.md'), md);
fs.writeFileSync(path.join(root, 'openapi.json'), JSON.stringify(spec, null, 2) + '\n');
console.log(`Generated ${routeDefinitions.length} route contracts`);
db.close();
