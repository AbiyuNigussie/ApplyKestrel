import { z } from 'zod';

const schema = z.object({
  APPLYKESTREL_API_URL: z.url().default('http://localhost:3000'),
  APPLYKESTREL_API_KEY: z.string().min(32),
  APPLYKESTREL_MCP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
});

export type McpConfig = z.infer<typeof schema>;
export const readMcpConfig = (): McpConfig => schema.parse(process.env);
