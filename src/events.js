const { Op, QueryTypes } = require('sequelize');
const { db, Event, Category, TicketType, Booking, BookingItem } = require('./db');
const { ensure, money, Decimal, paged, pageOptions } = require('./lib');
const { cancelLocked, loadBooking } = require('./bookings');
function typeView(type) { const t = type.get ? type.get({ plain: true }) : type; return { ...t, price: money(t.price), availableQuantity: t.isActive ? t.capacity - t.soldQuantity : 0 }; }
async function eventView(event, transaction) {
  const e = event.get({ plain: true });
  const types = await TicketType.findAll({ where: { eventId: e.id }, order: [['name', 'ASC']], transaction });
  const active = types.filter(t => t.isActive);
  return { ...e, category: await Category.findByPk(e.categoryId, { transaction }), ticketTypes: types.map(typeView), totalCapacity: types.reduce((sum, t) => sum + t.capacity, 0), soldQuantity: types.reduce((sum, t) => sum + t.soldQuantity, 0), availableQuantity: active.reduce((sum, t) => sum + t.capacity - t.soldQuantity, 0), startingPrice: active.length ? money(Decimal.min(...active.map(t => t.price))) : null };
}
async function owned(id, user, transaction) {
  const event = await Event.findOne({ where: { id, organizerId: user.id }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  ensure(event, 404, 'NOT_FOUND', 'Event not found'); return event;
}
function editable(event) { ensure(event.status !== 'CANCELLED' && event.startsAt > new Date(), 409, 'EVENT_NOT_EDITABLE', 'Cancelled or started events cannot be edited'); }
async function validateEvent(event, transaction) {
  ensure(new Date(event.endsAt) > new Date(event.startsAt), 400, 'INVALID_DATES', 'endsAt must be after startsAt');
  ensure(new Date(event.startsAt) > new Date(), 400, 'INVALID_DATES', 'startsAt must be in the future');
  ensure(await Category.findByPk(event.categoryId, { transaction }), 400, 'INVALID_CATEGORY', 'Category does not exist');
}
async function publication(event, transaction) {
  await validateEvent(event, transaction);
  const count = await TicketType.count({ where: { eventId: event.id, isActive: true, capacity: { [Op.gt]: 0 } }, transaction });
  ensure(count > 0, 409, 'PUBLICATION_REQUIREMENTS', 'At least one active ticket type with positive capacity is required');
}
const events = {
  async categories() { return Category.findAll({ order: [['name', 'ASC']] }); },
  async list({ query: q }) {
    const conditions = ["e.status = 'PUBLISHED'"]; const bind = {};
    const add = (condition, name, value) => { conditions.push(condition); bind[name] = value; };
    if (q.search) add("(e.title ILIKE $search ESCAPE '\\' OR e.description ILIKE $search ESCAPE '\\' OR e.venue_name ILIKE $search ESCAPE '\\')", 'search', `%${q.search.replace(/[\\%_]/g, '\\$&')}%`);
    if (q.category) add('e.category_id = $category', 'category', q.category);
    if (q.city) add('lower(e.city) = lower($city)', 'city', q.city);
    if (q.dateFrom) add('e.starts_at >= $dateFrom', 'dateFrom', q.dateFrom);
    if (q.dateTo) add('e.starts_at <= $dateTo', 'dateTo', q.dateTo);
    if (q.minPrice) add('p.starting_price >= $minPrice', 'minPrice', q.minPrice);
    if (q.maxPrice) add('p.starting_price <= $maxPrice', 'maxPrice', q.maxPrice);
    const from = `FROM events e LEFT JOIN LATERAL (SELECT min(price) AS starting_price FROM ticket_types WHERE event_id=e.id AND is_active) p ON true WHERE ${conditions.join(' AND ')}`;
    const sort = { dateAsc: 'e.starts_at ASC', dateDesc: 'e.starts_at DESC', priceAsc: 'p.starting_price ASC NULLS LAST', priceDesc: 'p.starting_price DESC NULLS LAST', newest: 'e.created_at DESC' }[q.sort];
    return db.transaction({ isolationLevel: 'REPEATABLE READ' }, async transaction => {
      const [{ total }] = await db.query(`SELECT count(*)::integer AS total ${from}`, { bind, type: QueryTypes.SELECT, transaction });
      const ids = await db.query(`SELECT e.id ${from} ORDER BY ${sort}, e.id ASC LIMIT $limit OFFSET $offset`, { bind: { ...bind, ...pageOptions(q) }, type: QueryTypes.SELECT, transaction });
      const rows = []; for (const { id } of ids) rows.push(await eventView(await Event.findByPk(id, { transaction }), transaction));
      return paged(rows, total, q);
    });
  },
  async get({ params }) { const e = await Event.findOne({ where: { id: params.eventId, status: 'PUBLISHED' } }); ensure(e, 404, 'NOT_FOUND', 'Published event not found'); return eventView(e); },
  async types(context) { return (await events.get(context)).ticketTypes; },
  async organizerList({ user, query }) {
    const { rows, count } = await Event.findAndCountAll({ where: { organizerId: user.id, ...(query.status ? { status: query.status } : {}) }, ...pageOptions(query), order: [['createdAt', 'DESC'], ['id', 'ASC']] });
    return paged(await Promise.all(rows.map(e => eventView(e))), count, query);
  },
  async organizerGet({ user, params }) { return eventView(await owned(params.eventId, user)); },
  async create({ body, user }) {
    return db.transaction(async transaction => {
      await validateEvent(body, transaction);
      const { ticketTypes = [], ...fields } = body;
      const event = await Event.create({ ...fields, organizerId: user.id }, { transaction });
      for (const type of ticketTypes) await TicketType.create({ ...type, eventId: event.id }, { transaction });
      return eventView(event, transaction);
    });
  },
  async update({ params, user, body }) {
    return db.transaction(async transaction => {
      const event = await owned(params.eventId, user, transaction); editable(event);
      const hasBookings = await Booking.count({ where: { eventId: event.id }, transaction });
      if (hasBookings) ensure(!['startsAt', 'endsAt', 'timezone', 'currency'].some(k => k in body), 409, 'HISTORICAL_EVENT', 'Schedule, timezone and currency cannot change after bookings exist');
      await validateEvent({ ...event.get({ plain: true }), ...body }, transaction);
      await event.update(body, { transaction }); return eventView(event, transaction);
    });
  },
  async remove({ params, user }) {
    return db.transaction(async transaction => {
      const event = await owned(params.eventId, user, transaction);
      ensure(event.status === 'DRAFT' && !(await Booking.count({ where: { eventId: event.id }, transaction })), 409, 'DELETE_FORBIDDEN', 'Only drafts without bookings can be deleted');
      await event.destroy({ transaction }); return { message: 'Draft deleted' };
    });
  },
  async publish({ params, user }) {
    return db.transaction(async transaction => {
      const event = await owned(params.eventId, user, transaction); editable(event);
      await publication(event, transaction);
      if (event.status !== 'PUBLISHED') await event.update({ status: 'PUBLISHED', publishedAt: new Date() }, { transaction });
      return eventView(event, transaction);
    });
  },
  async cancel({ params, user }) {
    return db.transaction(async transaction => {
      const event = await owned(params.eventId, user, transaction);
      if (event.status !== 'CANCELLED') {
        const affected = await Booking.findAll({ where: { eventId: event.id, status: 'CONFIRMED' }, order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE });
        for (const booking of affected) await cancelLocked(booking, transaction, 'Event cancelled');
        await event.update({ status: 'CANCELLED', cancelledAt: new Date() }, { transaction });
      }
      return eventView(event, transaction);
    });
  },
  async addType({ params, user, body }) {
    return db.transaction(async transaction => { const event = await owned(params.eventId, user, transaction); editable(event); const type = await TicketType.create({ ...body, eventId: event.id }, { transaction }); return typeView(type); });
  },
  async updateType({ params, user, body }) {
    return db.transaction(async transaction => {
      const event = await owned(params.eventId, user, transaction); editable(event);
      const type = await TicketType.findOne({ where: { id: params.ticketTypeId, eventId: event.id }, transaction, lock: transaction.LOCK.UPDATE });
      ensure(type, 404, 'NOT_FOUND', 'Ticket type not found');
      ensure(body.capacity === undefined || body.capacity >= type.soldQuantity, 409, 'CAPACITY_BELOW_SOLD', 'Capacity cannot be less than sold quantity');
      await type.update(body, { transaction });
      if (event.status === 'PUBLISHED') await publication(event, transaction);
      return typeView(type);
    });
  },
  async removeType({ params, user }) {
    return db.transaction(async transaction => {
      const event = await owned(params.eventId, user, transaction); editable(event);
      const type = await TicketType.findOne({ where: { id: params.ticketTypeId, eventId: event.id }, transaction, lock: transaction.LOCK.UPDATE });
      ensure(type, 404, 'NOT_FOUND', 'Ticket type not found');
      ensure(!(await BookingItem.count({ where: { ticketTypeId: type.id }, transaction })), 409, 'HISTORICAL_TICKET_TYPE', 'Ticket types with historical bookings cannot be deleted; deactivate instead');
      await type.destroy({ transaction }); if (event.status === 'PUBLISHED') await publication(event, transaction);
      return { message: 'Ticket type deleted' };
    });
  },
  async bookings({ params, user, query }) {
    await owned(params.eventId, user);
    const { rows, count } = await Booking.findAndCountAll({ where: { eventId: params.eventId }, ...pageOptions(query), order: [['createdAt', 'DESC'], ['id', 'ASC']] });
    const data = []; for (const row of rows) { const b = await loadBooking(row.id); for (const i of b.items) delete i.tickets; data.push(b); }
    return paged(data, count, query);
  },
  async stats({ params, user }) {
    return db.transaction({ isolationLevel: 'REPEATABLE READ' }, async transaction => {
      const event = await owned(params.eventId, user, transaction);
      const rows = await Booking.findAll({ where: { eventId: event.id }, transaction });
      const view = await eventView(event, transaction);
      return { eventId: event.id, currency: event.currency, totalBookings: rows.length, confirmedBookings: rows.filter(b => b.status === 'CONFIRMED').length, cancelledBookings: rows.filter(b => b.status === 'CANCELLED').length, reservedValue: money(rows.filter(b => b.status === 'CONFIRMED').reduce((s, b) => s.plus(b.totalAmount), new Decimal(0))), collectedRevenue: '0.00', paymentRequired: false, totalCapacity: view.totalCapacity, soldQuantity: view.soldQuantity, availableQuantity: view.availableQuantity };
    });
  }
};
module.exports = { events, eventView };
