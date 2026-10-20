import { ApplyKestrelClient } from './client.js';
import { readMcpConfig } from './config.js';
import { ApplyKestrelMcpServer } from './server.js';

try {
  await new ApplyKestrelMcpServer(new ApplyKestrelClient(readMcpConfig())).serve();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'ApplyKestrel MCP server failed');
  process.exitCode = 1;
}
