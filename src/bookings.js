const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const { db, User, Event, TicketType, Booking, BookingItem, Ticket, Notification } = require('./db');
const { ensure, hash, random, money, Decimal, pageOptions, paged } = require('./lib');
const includes = [{ model: BookingItem, as: 'items', include: [{ model: Ticket, as: 'tickets' }] }, { model: Event, as: 'event' }];
function ticketView(ticket) { const t = ticket.get ? ticket.get({ plain: true }) : ticket; return { id: t.id, bookingItemId: t.bookingItemId, ticketCode: t.ticketCode, status: t.status, createdAt: t.createdAt, updatedAt: t.updatedAt, qrPayload: t.status === 'VALID' ? JSON.stringify({ version: 1, ticketId: t.id, ticketCode: t.ticketCode }) : null }; }
function bookingView(booking) {
  const b = booking.get({ plain: true });
  delete b.requestHash; delete b.idempotencyKey;
  b.paymentRequired = false;
  b.items = (b.items || []).sort((a, c) => a.ticketTypeId.localeCompare(c.ticketTypeId)).map(i => ({ ...i, unitPrice: money(i.unitPrice), lineTotal: money(i.lineTotal), tickets: (i.tickets || []).map(ticketView) }));
  b.subtotal = money(b.subtotal); b.totalAmount = money(b.totalAmount);
  return b;
}
async function loadBooking(id, userId, transaction) {
  const b = await Booking.findOne({ where: { id, ...(userId ? { userId } : {}) }, include: includes, transaction });
  ensure(b, 404, 'NOT_FOUND', 'Booking not found'); return bookingView(b);
}
async function quoteInTransaction(body, transaction) {
  // Every inventory writer locks the event first, then ticket types in UUID order.
  const event = await Event.findByPk(body.eventId, { transaction, lock: transaction.LOCK.UPDATE });
  ensure(event && event.status === 'PUBLISHED', 404, 'NOT_FOUND', 'Published event not found');
  ensure(event.startsAt > new Date(), 409, 'EVENT_STARTED', 'Event has already started');
  const types = await TicketType.findAll({ where: { eventId: event.id, id: body.items.map(i => i.ticketTypeId) }, order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE });
  const items = [...body.items].sort((a, b) => a.ticketTypeId.localeCompare(b.ticketTypeId)).map(item => {
    const type = types.find(t => t.id === item.ticketTypeId);
    ensure(type?.isActive, 400, 'INVALID_TICKET_TYPE', 'Ticket type is unavailable or belongs to another event');
    ensure(type.capacity - type.soldQuantity >= item.quantity, 409, 'INSUFFICIENT_INVENTORY', 'Not enough tickets available');
    return { ticketTypeId: type.id, ticketTypeName: type.name, quantity: item.quantity, unitPrice: money(type.price), lineTotal: money(new Decimal(type.price).times(item.quantity)) };
  });
  const total = money(items.reduce((sum, i) => sum.plus(i.lineTotal), new Decimal(0)));
  return { event, types, quote: { eventId: event.id, currency: event.currency, items, subtotal: total, totalAmount: total, paymentStatus: 'UNPAID', paymentRequired: false, reservesInventory: false } };
}
async function notify(userId, type, title, message, data, transaction) { return Notification.create({ userId, type, title, message, data }, { transaction }); }
async function cancelLocked(booking, transaction, reason = 'Booking cancelled') {
  if (booking.status === 'CANCELLED') return;
  const items = await BookingItem.findAll({ where: { bookingId: booking.id }, order: [['ticketTypeId', 'ASC']], transaction });
  for (const item of items) {
    const type = await TicketType.findByPk(item.ticketTypeId, { transaction, lock: transaction.LOCK.UPDATE });
    ensure(type.soldQuantity >= item.quantity, 500, 'INVENTORY_INVARIANT', 'Unable to cancel booking');
    await type.update({ soldQuantity: type.soldQuantity - item.quantity }, { transaction });
  }
  await Ticket.update({ status: 'CANCELLED' }, { where: { bookingItemId: items.map(i => i.id) }, transaction });
  await booking.update({ status: 'CANCELLED', cancelledAt: new Date() }, { transaction });
  await notify(booking.userId, 'BOOKING_CANCELLED', reason, `${booking.bookingReference} has been cancelled. No payment was processed.`, { bookingId: booking.id, eventId: booking.eventId }, transaction);
}
const bookings = {
  async quote({ body }) { return db.transaction(async t => (await quoteInTransaction(body, t)).quote); },
  async create({ body, user, req }) {
    const key = req.get('Idempotency-Key');
    ensure(key && /^[A-Za-z0-9._:-]{1,128}$/.test(key), 400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key must be 1–128 letters, digits, dots, underscores, colons, or hyphens');
    const requestHash = hash(JSON.stringify({ eventId: body.eventId, items: [...body.items].sort((a, b) => a.ticketTypeId.localeCompare(b.ticketTypeId)) }));
    return db.transaction(async transaction => {
      // Serialize same-user requests before checking the unique key, including retries for different events.
      // NO KEY UPDATE permits FK KEY SHARE locks when cancellation inserts notifications.
      // FOR UPDATE here would deadlock with event cancellation waiting on that user FK.
      await User.findByPk(user.id, { transaction, lock: transaction.LOCK.NO_KEY_UPDATE });
      const existing = await Booking.findOne({ where: { userId: user.id, idempotencyKey: key }, transaction });
      if (existing) {
        ensure(existing.requestHash === requestHash, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key was already used for a different request');
        return { ...(await loadBooking(existing.id, user.id, transaction)), idempotentReplay: true };
      }
      const { event, types, quote } = await quoteInTransaction(body, transaction);
      const booking = await Booking.create({ bookingReference: `EHT-${randomUUID().replaceAll('-', '').toUpperCase()}`, userId: user.id, eventId: event.id, currency: event.currency, subtotal: quote.subtotal, totalAmount: quote.totalAmount, idempotencyKey: key, requestHash, confirmedAt: new Date() }, { transaction });
      for (const item of quote.items) {
        const saved = await BookingItem.create({ ...item, bookingId: booking.id }, { transaction });
        await Ticket.bulkCreate(Array.from({ length: item.quantity }, () => ({ bookingItemId: saved.id, ticketCode: random(), status: 'VALID' })), { transaction });
        const type = types.find(t => t.id === item.ticketTypeId);
        await type.update({ soldQuantity: type.soldQuantity + item.quantity }, { transaction });
      }
      await notify(user.id, 'BOOKING_CONFIRMED', 'Booking confirmed', `Your reservation for ${event.title} is confirmed. Payment remains unpaid.`, { bookingId: booking.id, eventId: event.id }, transaction);
      return { ...(await loadBooking(booking.id, user.id, transaction)), idempotentReplay: false };
    });
  },
  async list({ user, query }) {
    const where = { userId: user.id, ...(query.status ? { status: query.status } : {}) };
    const eventWhere = query.period ? { startsAt: { [query.period === 'upcoming' ? Op.gt : Op.lte]: new Date() } } : undefined;
    const { count, rows } = await Booking.findAndCountAll({ where, include: [{ model: Event, as: 'event', ...(eventWhere ? { where: eventWhere } : {}) }], ...pageOptions(query), order: [['createdAt', 'DESC'], ['id', 'ASC']] });
    const data = await Promise.all(rows.map(b => loadBooking(b.id, user.id)));
    return paged(data, count, query);
  },
  async get({ params, user }) { return loadBooking(params.bookingId, user.id); },
  async tickets({ params, user }) { const b = await loadBooking(params.bookingId, user.id); return b.items.flatMap(i => i.tickets); },
  async ticket({ params, user }) {
    const ticket = await Ticket.findOne({ where: { id: params.ticketId }, include: [{ model: BookingItem, as: 'item', required: true, include: [{ model: Booking, as: 'booking', required: true, where: { userId: user.id } }] }] });
    ensure(ticket, 404, 'NOT_FOUND', 'Ticket not found'); return { ...ticketView(ticket), bookingId: ticket.item.bookingId, ticketTypeName: ticket.item.ticketTypeName };
  },
  async cancel({ params, user }) {
    const found = await Booking.findOne({ where: { id: params.bookingId, userId: user.id } });
    ensure(found, 404, 'NOT_FOUND', 'Booking not found');
    return db.transaction(async transaction => {
      const event = await Event.findByPk(found.eventId, { transaction, lock: transaction.LOCK.UPDATE });
      const booking = await Booking.findByPk(found.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (booking.status !== 'CANCELLED') {
        ensure(event.startsAt > new Date(), 409, 'EVENT_STARTED', 'Cancellation is unavailable after the event starts');
        await cancelLocked(booking, transaction);
      }
      return loadBooking(booking.id, user.id, transaction);
    });
  }
};
module.exports = { bookings, cancelLocked, notify, bookingView, loadBooking, ticketView };
