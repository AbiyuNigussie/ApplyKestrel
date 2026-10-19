import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url().default('redis://localhost:6379'),
  DISCOVERY_API_KEY: z.string().min(32),
  DISCOVERY_DEDUP_WINDOW_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
  ETHIOJOBS_LIVE_ENABLED: z.string().default('false').transform((value) => value === 'true'),
  ETHIOJOBS_BASE_URL: z.url().default('https://ethiojobs.net'),
  ETHIOJOBS_MAX_PAGES: z.coerce.number().int().min(1).max(100).default(10),
});

export type ApiConfig = z.infer<typeof schema>;
export const readApiConfig = (): ApiConfig => schema.parse(process.env);
