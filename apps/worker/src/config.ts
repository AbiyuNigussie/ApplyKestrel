import { z } from 'zod';

const optionalNonempty = z.preprocess((value) => value === '' ? undefined : value, z.string().min(1).optional());
const optionalUrl = z.preprocess((value) => value === '' ? undefined : value, z.url().optional());

const schema = z.object({
  DATABASE_URL: z.url(),
  REDIS_URL: z.url().default('redis://localhost:6379'),
  LOG_LEVEL: z.string().default('info'),
  OPENCLAW_TELEGRAM_TARGET: optionalNonempty,
  OPENCLAW_WEBHOOK_URL: optionalUrl,
  OPENCLAW_WEBHOOK_TOKEN: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
  OPENCLAW_WEBHOOK_AGENT_ID: z.string().min(1).default('main'),
  OPENCLAW_WEBHOOK_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(10000),
  OPENCLAW_WEBHOOK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  OPENCLAW_WEBHOOK_RETRY_BASE_MS: z.coerce.number().int().min(100).max(60000).default(2000),
  OPENCLAW_WEBHOOK_RECONCILE_MS: z.coerce.number().int().min(5000).max(3600000).default(30000),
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
}).superRefine((value, context) => {
  if (value.OPENCLAW_WEBHOOK_URL && !value.OPENCLAW_WEBHOOK_TOKEN) {
    context.addIssue({ code: 'custom', path: ['OPENCLAW_WEBHOOK_TOKEN'], message: 'Webhook token is required when OPENCLAW_WEBHOOK_URL is configured' });
  }
});
export type WorkerConfig = z.infer<typeof schema>;
export const readWorkerConfig = (): WorkerConfig => schema.parse(process.env);
