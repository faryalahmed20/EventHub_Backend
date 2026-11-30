const crypto = require('node:crypto');
const Decimal = require('decimal.js');
const pino = require('pino');
const config = require('./config');
const logger = pino({ level: config.LOG_LEVEL, redact: ['password', 'token', 'authorization', 'refreshToken', 'passwordHash', 'tokenHash'], base: undefined });
class ApiError extends Error { constructor(status, code, message, details) { super(message); Object.assign(this, { status, code, details }); } }
function ensure(condition, status, code, message) { if (!condition) throw new ApiError(status, code, message); }
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const random = () => crypto.randomBytes(32).toString('hex');
const money = value => new Decimal(value).toFixed(2);
const userView = user => { const { id, fullName, email, role, phone, avatarUrl, isActive, createdAt, updatedAt } = user.get({ plain: true }); return { id, fullName, email, role, phone, avatarUrl, isActive, createdAt, updatedAt }; };
function pageOptions(query) { return { limit: query.limit, offset: (query.page - 1) * query.limit }; }
function paged(rows, count, query) { return { data: rows, pagination: { page: query.page, limit: query.limit, total: count, totalPages: Math.ceil(count / query.limit) } }; }
module.exports = { ApiError, ensure, hash, random, money, userView, logger, pageOptions, paged, Decimal };
