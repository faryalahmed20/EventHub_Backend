require('dotenv').config({ quiet: true });
const common = { dialect: 'postgres', logging: false, seederStorage: 'sequelize', dialectOptions: process.env.DB_SSL === 'true' ? { ssl: { require: true, rejectUnauthorized: true } } : {} };
module.exports = { development: { ...common, use_env_variable: 'DATABASE_URL' }, production: { ...common, use_env_variable: 'DATABASE_URL' }, test: { ...common, use_env_variable: 'TEST_DATABASE_URL' } };
