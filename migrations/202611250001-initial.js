'use strict';
const fs = require('node:fs');
const path = require('node:path');
module.exports = {
  async up(queryInterface) { await queryInterface.sequelize.transaction(async transaction => { await queryInterface.sequelize.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'), { transaction }); }); },
  async down(queryInterface) { await queryInterface.sequelize.transaction(async transaction => { for (const table of ['notifications','tickets','booking_items','bookings','ticket_types','events','categories','password_reset_tokens','refresh_tokens','users']) await queryInterface.dropTable(table, { transaction }); }); }
};
