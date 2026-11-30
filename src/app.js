const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const { randomUUID } = require('node:crypto');
const { UniqueConstraintError, ForeignKeyConstraintError, DatabaseError } = require('sequelize');
const config = require('./config');
const { ApiError, ensure, logger } = require('./lib');
const { authenticate } = require('./auth');
const { schemas: s, z } = require('./validation');
const { routeDefinitions } = require('./routes');
const app = express();
app.disable('x-powered-by'); app.set('trust proxy', config.TRUST_PROXY_HOPS);
app.use((req, res, next) => {
  req.requestId = randomUUID(); res.set('X-Request-Id', req.requestId);
  const start = Date.now();
  res.on('finish', () => logger.info({ requestId: req.requestId, method: req.method, route: req.route?.path || 'unmatched', status: res.statusCode, durationMs: Date.now() - start }, 'request'));
  next();
});
app.use(helmet());
const origins = config.CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({ origin(origin, callback) { callback(origin && !origins.includes(origin) ? new ApiError(403, 'CORS_DENIED', 'Origin is not allowed') : null, true); }, allowedHeaders: ['Content-Type', 'Authorization', 'ngrok-skip-browser-warning'], exposedHeaders: ['X-Request-Id'], methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'] }));
app.use(express.json({ limit: '64kb' }));
app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const limitHandler = (req, res) => res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests; try later' }, requestId: req.requestId });
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false, handler: limitHandler });
const resetLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, handler: limitHandler });
app.use('/api/v1/auth', authLimiter);
app.use('/api/v1/auth/forgot-password', resetLimiter);
app.use('/api/v1/auth/reset-password', resetLimiter);
app.use('/api/v1/users/me/password', authLimiter);
for (const definition of routeDefinitions) {
  const middleware = [];
  if (definition.role !== 'PUBLIC') middleware.push(authenticate, (req, res, next) => {
    try { ensure(definition.role === 'AUTHENTICATED' || req.user.role === definition.role, 403, 'FORBIDDEN', `${definition.role} role required`); next(); } catch (e) { next(e); }
  });
  app[definition.method](`/api/v1${definition.path}`, ...middleware, async (req, res) => {
    const paramFields = Object.fromEntries([...definition.path.matchAll(/:(\w+)/g)].map(m => [m[1], s.id]));
    function parse(schema, value) {
      const result = schema.safeParse(value);
      if (!result.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', result.error.issues.map(i => ({ path: i.path.join('.'), message: i.message })));
      return result.data;
    }
    const context = { req, user: req.user, body: parse(definition.body || s.empty, req.body || {}), query: parse(definition.query || s.empty, req.query), params: parse(z.object(paramFields).strict(), req.params) };
    const data = await definition.handler(context);
    res.status(definition.idempotency && data.idempotentReplay ? 200 : definition.status || 200).json({ success: true, ...(definition.paginated ? data : { data }) });
  });
}
app.use((req, res, next) => next(new ApiError(404, 'NOT_FOUND', 'Route not found')));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  let safe = error;
  if (error instanceof UniqueConstraintError) safe = new ApiError(409, 'CONFLICT', 'A unique value already exists');
  else if (error instanceof ForeignKeyConstraintError) safe = new ApiError(409, 'REFERENCE_CONFLICT', 'Referenced record is missing or in use');
  else if (error.type === 'entity.parse.failed') safe = new ApiError(400, 'INVALID_JSON', 'Malformed JSON body');
  else if (error.type === 'entity.too.large') safe = new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 64 KB');
  else if (error instanceof DatabaseError && ['40001', '40P01', '55P03', '57014'].includes(error.parent?.code)) safe = new ApiError(503, 'RETRY_REQUEST', 'Temporary database contention; retry with the same idempotency key');
  if (!(safe instanceof ApiError) || safe.status >= 500) logger.error({ requestId: req.requestId, code: safe.code || 'INTERNAL_ERROR', errorType: error.name }, 'Request failed');
  if (!(safe instanceof ApiError)) safe = new ApiError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  res.status(safe.status).json({ success: false, error: { code: safe.code, message: safe.message, ...(safe.details ? { details: safe.details } : {}) }, requestId: req.requestId });
});
module.exports = app;
