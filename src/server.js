const config = require('./config');
const app = require('./app');
const { db } = require('./db');
const { logger } = require('./lib');
const { mailer } = require('./auth');
let server;
let shuttingDown = false;
async function shutdown(signal, failed = false) {
  if (shuttingDown) return; shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  const deadline = setTimeout(() => process.exit(1), 10000); deadline.unref();
  if (server) await new Promise(resolve => server.close(resolve));
  mailer.close(); await db.close(); clearTimeout(deadline); process.exit(failed ? 1 : 0);
}
process.on('SIGINT', () => shutdown('SIGINT')); process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', () => shutdown('unhandledRejection', true));
process.on('uncaughtException', () => shutdown('uncaughtException', true));
(async () => {
  try { await db.authenticate(); await db.query('SELECT id FROM users LIMIT 0'); server = app.listen(config.PORT, config.HOST, () => logger.info({ port: config.PORT }, 'EventHub API listening')); server.on('error', () => shutdown('listenError', true)); }
  catch { logger.fatal({ code: 'STARTUP_FAILED' }, 'Database unavailable or migrations missing'); await shutdown('startup', true); }
})();
