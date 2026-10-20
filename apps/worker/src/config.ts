import { z } from 'zod';

const optionalNonempty = z.preprocess((value) => value === '' ? undefined : value, z.string().min(1).optional());

const schema = z.object({
  DATABASE_URL: z.url(),
  REDIS_URL: z.url().default('redis://localhost:6379'),
  LOG_LEVEL: z.string().default('info'),
  OPENCLAW_TELEGRAM_TARGET: optionalNonempty,
  MATCH_MAX_JOBS: z.coerce.number().int().min(1).max(1000).default(100),
  DISCOVERY_DEDUP_WINDOW_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
  MATCH_DEDUP_WINDOW_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
  CYCLE_TIMEOUT_MS: z.coerce.number().int().min(30000).max(3600000).default(900000),
  ETHIOJOBS_LIVE_ENABLED: z.string().default('false').transform((value) => value === 'true'),
  ETHIOJOBS_BASE_URL: z.url().default('https://ethiojobs.net'),
  ETHIOJOBS_CATEGORY_PATH: z.string().startsWith('/').default('/jobs/it,-computer-science-and-software-engineering'),
  ETHIOJOBS_MIN_DELAY_MS: z.coerce.number().int().min(1000).default(2000),
  ETHIOJOBS_MAX_PAGES: z.coerce.number().int().min(1).max(100).default(10),
  ETHIOJOBS_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(3),
  ETHIOJOBS_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(5000).max(120000).default(30000),
  ETHIOJOBS_USER_AGENT: z.string().min(10).default('ApplyKestrel/0.1 (+contact@example.com)'),
});
export type WorkerConfig = z.infer<typeof schema>;
export const readWorkerConfig = (): WorkerConfig => schema.parse(process.env);
