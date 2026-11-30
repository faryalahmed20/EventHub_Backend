const { z } = require('zod');
const id = z.uuid().toLowerCase();
const text = max => z.string().trim().min(1).max(max);
const password = z.string().min(10).max(72).refine(v => Buffer.byteLength(v, 'utf8') <= 72, 'Password must be at most 72 UTF-8 bytes');
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const role = z.enum(['USER', 'ORGANIZER']);
const price = z.string().regex(/^(0|[1-9]\d{0,7})(\.\d{1,2})?$/, 'Use a nonnegative decimal string with at most two decimal places');
const date = z.iso.datetime({ offset: true });
const url = z.url().max(2048).refine(v => /^https?:\/\//.test(v), 'HTTP(S) URL required');
const empty = z.object({}).strict();
const pagination = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
const ticketFields = { name: z.enum(['General', 'VIP']), price, capacity: z.number().int().min(0).max(1000000), isActive: z.boolean() };
const ticket = z.object({ ...ticketFields, isActive: ticketFields.isActive.default(true) }).strict();
const currency = z.string().regex(/^[A-Z]{3}$/).refine(v => Intl.supportedValuesOf('currency').includes(v), 'Use a supported ISO currency code');
const eventFields = {
  categoryId: id, title: text(200), description: text(20000), venueName: text(200), address: text(500), city: text(100),
  imageUrl: url.nullable().optional(), startsAt: date, endsAt: date,
  timezone: text(80).refine(v => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }, 'Use an IANA timezone'),
  currency: currency.default('PKR')
};
const nonempty = schema => schema.refine(v => Object.keys(v).length > 0, 'Supply at least one field');
const booking = z.object({ eventId: id, items: z.array(z.object({ ticketTypeId: id, quantity: z.number().int().min(1).max(20) }).strict()).min(1).max(2) }).strict().refine(v => new Set(v.items.map(i => i.ticketTypeId)).size === v.items.length, 'Duplicate ticket types are not allowed').refine(v => v.items.reduce((s, i) => s + i.quantity, 0) <= 20, 'Maximum 20 tickets per booking');
const schemas = {
  empty, id, pagination, price, booking,
  register: z.object({ fullName: text(120), email, password, role, phone: text(30).optional() }).strict(),
  login: z.object({ email, password: z.string().min(1).max(100), role }).strict(),
  token: z.object({ refreshToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  forgot: z.object({ email }).strict(), reset: z.object({ token: z.string().regex(/^[a-f0-9]{64}$/), password }).strict(),
  profile: nonempty(z.object({ fullName: text(120).optional(), phone: text(30).nullable().optional(), avatarUrl: url.nullable().optional() }).strict()),
  password: z.object({ currentPassword: z.string().min(1).max(100), newPassword: password }).strict(),
  event: z.object({ ...eventFields, ticketTypes: z.array(ticket).min(1).max(2).optional() }).strict(),
  eventPatch: nonempty(z.object({ ...eventFields, currency }).partial().strict()), ticket,
  ticketPatch: nonempty(z.object(ticketFields).partial().strict()),
  eventsQuery: pagination.extend({ search: text(120).optional(), category: id.optional(), city: text(100).optional(), dateFrom: date.optional(), dateTo: date.optional(), minPrice: price.optional(), maxPrice: price.optional(), sort: z.enum(['dateAsc', 'dateDesc', 'priceAsc', 'priceDesc', 'newest']).default('dateAsc') }).strict().refine(q => !q.dateFrom || !q.dateTo || new Date(q.dateFrom) <= new Date(q.dateTo), 'Invalid date range').refine(q => !q.minPrice || !q.maxPrice || Number(q.minPrice) <= Number(q.maxPrice), 'Invalid price range'),
  organizerQuery: pagination.extend({ status: z.enum(['DRAFT', 'PUBLISHED', 'CANCELLED']).optional() }).strict(),
  bookingsQuery: pagination.extend({ status: z.enum(['CONFIRMED', 'CANCELLED']).optional(), period: z.enum(['upcoming', 'past']).optional() }).strict(),
  notificationsQuery: pagination.extend({ unread: z.enum(['true', 'false']).optional() }).strict()
};
module.exports = { schemas, z };
