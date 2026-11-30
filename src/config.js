require('dotenv').config({ quiet: true });
const { z } = require('zod');
const env = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000), HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().url(), DB_SSL: z.enum(['true', 'false']).default('false'),
  JWT_SECRET: z.string().min(32).refine(v => !v.startsWith('replace-'), 'Replace example JWT secret'),
  JWT_ISSUER: z.string().default('eventhub'), JWT_AUDIENCE: z.string().default('eventhub-flutter'),
  ACCESS_TOKEN_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  CORS_ORIGINS: z.string().default(''), TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
  SMTP_HOST: z.string().min(1), SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false'), SMTP_USER: z.string().default(''), SMTP_PASSWORD: z.string().default(''),
  SMTP_FROM: z.string().min(1), PASSWORD_RESET_URL: z.string().url()
}).safeParse(process.env);
if (!env.success) throw new Error(`Invalid environment: ${env.error.issues.map(i => i.path.join('.')).join(', ')}`);
const config = env.data;
if (!/^postgres(ql)?:/.test(config.DATABASE_URL)) throw new Error('DATABASE_URL must use PostgreSQL');
if (config.NODE_ENV === 'production' && !config.PASSWORD_RESET_URL.startsWith('https://')) throw new Error('Production reset URL requires HTTPS');
module.exports = config;
