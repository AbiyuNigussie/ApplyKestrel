import { z } from 'zod';

const optionalNonempty = z.preprocess((value) => value === '' ? undefined : value, z.string().min(1).optional());

const schema = z.object({
  APPLYKESTREL_API_URL: z.url().default('http://localhost:3000'),
  APPLYKESTREL_API_KEY: z.string().min(32).optional(),
  APP_API_KEY: z.string().min(32).optional(),
  APPLYKESTREL_MCP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  APPLYKESTREL_EXPORT_DIR: optionalNonempty,
}).refine((value) => Boolean(value.APPLYKESTREL_API_KEY ?? value.APP_API_KEY), {
  message: 'APPLYKESTREL_API_KEY or APP_API_KEY is required',
});

export interface McpConfig {
  APPLYKESTREL_API_URL: string;
  APPLYKESTREL_API_KEY: string;
  APPLYKESTREL_MCP_TIMEOUT_MS: number;
  APPLYKESTREL_EXPORT_DIR?: string;
}

export const readMcpConfig = (environment: NodeJS.ProcessEnv = process.env): McpConfig => {
  const parsed = schema.parse(environment);
  const apiKey = parsed.APPLYKESTREL_API_KEY ?? parsed.APP_API_KEY;
  if (!apiKey) throw new Error('APPLYKESTREL_API_KEY or APP_API_KEY is required');
  return {
    APPLYKESTREL_API_URL: parsed.APPLYKESTREL_API_URL,
    APPLYKESTREL_API_KEY: apiKey,
    APPLYKESTREL_MCP_TIMEOUT_MS: parsed.APPLYKESTREL_MCP_TIMEOUT_MS,
    ...(parsed.APPLYKESTREL_EXPORT_DIR ? { APPLYKESTREL_EXPORT_DIR: parsed.APPLYKESTREL_EXPORT_DIR } : {}),
  };
};
