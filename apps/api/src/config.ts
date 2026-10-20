import { z } from 'zod';

const optionalNonempty = z.preprocess((value) => value === '' ? undefined : value, z.string().min(1).optional());

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url().default('redis://localhost:6379'),
  DISCOVERY_API_KEY: z.string().min(32),
  APP_API_KEY: z.string().min(32).optional(),
  CANDIDATE_ENCRYPTION_KEY: optionalNonempty,
  OPENCLAW_TELEGRAM_TARGET: optionalNonempty,
  MATCH_MAX_JOBS: z.coerce.number().int().min(1).max(1000).default(100),
  NOTIFICATION_LEASE_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  NOTIFICATION_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  DISCOVERY_DEDUP_WINDOW_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
  MATCH_DEDUP_WINDOW_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
  CYCLE_DEDUP_WINDOW_SECONDS: z.coerce.number().int().min(60).max(86400).default(1800),
  CYCLE_TIMEOUT_MS: z.coerce.number().int().min(30000).max(3600000).default(900000),
  ETHIOJOBS_LIVE_ENABLED: z.string().default('false').transform((value) => value === 'true'),
  ETHIOJOBS_BASE_URL: z.url().default('https://ethiojobs.net'),
  ETHIOJOBS_MAX_PAGES: z.coerce.number().int().min(1).max(100).default(10),
});

export type ApiConfig = z.infer<typeof schema>;
export const readApiConfig = (): ApiConfig => schema.parse(process.env);
