const { randomUUID } = require('node:crypto');
const bcrypt = require('bcrypt');
module.exports = {
  async up(q) {
    if (process.env.NODE_ENV === 'production') throw new Error('Development seed is forbidden in production');
    await q.sequelize.transaction(async transaction => {
      const now = new Date();
      const stamp = row => ({ id: randomUUID(), ...row, created_at: now, updated_at: now });
      const categories = ['Tech', 'Music', 'Business', 'Arts', 'Sports'].map(name => stamp({ name, slug: name.toLowerCase() }));
      await q.bulkInsert('categories', categories, { transaction });
      const password_hash = await bcrypt.hash('EventHubDev!2026', 12);
      const user = stamp({ full_name: 'Demo User', email: 'user@eventhub.local', password_hash, role: 'USER', is_active: true });
      const organizer = stamp({ full_name: 'Demo Organizer', email: 'organizer@eventhub.local', password_hash, role: 'ORGANIZER', is_active: true });
      await q.bulkInsert('users', [user, organizer], { transaction });
      const titles = ['Karachi Tech Summit', 'AI Conference Karachi', 'UI/UX Workshop'];
      for (let i = 0; i < titles.length; i++) {
        const starts = new Date(Date.now() + (30 + i * 7) * 86400000);
        const event = stamp({ organizer_id: organizer.id, category_id: categories[0].id, title: titles[i], description: 'Meet the Karachi community for talks, networking and practical sessions.', venue_name: i === 1 ? 'Beach View Hall' : 'Expo Centre', address: i === 1 ? 'Clifton, Karachi' : 'University Road, Gulshan-e-Iqbal', city: 'Karachi', starts_at: starts, ends_at: new Date(starts.getTime() + 4 * 3600000), timezone: 'Asia/Karachi', status: 'PUBLISHED', currency: 'PKR', published_at: now });
        await q.bulkInsert('events', [event], { transaction });
        await q.bulkInsert('ticket_types', ['General', 'VIP'].map((name, j) => stamp({ event_id: event.id, name, price: `${(2000 + i * 500) * (j + 1)}.00`, capacity: j ? 30 : 100, sold_quantity: 0, is_active: true })), { transaction });
      }
    });
  },
  async down() { throw new Error('Seed rollback intentionally disabled: preserve reservation history. Use an isolated disposable database.'); }
};
