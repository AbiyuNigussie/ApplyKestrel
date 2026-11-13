import { describe, expect, it } from 'vitest';
import { readMcpConfig } from './config.js';

describe('MCP configuration', () => {
  it('uses the shared API key for local .env development', () => {
    const config = readMcpConfig({ APP_API_KEY: 'a'.repeat(32) });

    expect(config.APPLYKESTREL_API_KEY).toBe('a'.repeat(32));
    expect(config.APPLYKESTREL_API_URL).toBe('http://localhost:3000');
  });

  it('prefers the dedicated MCP API key', () => {
    const config = readMcpConfig({
      APP_API_KEY: 'a'.repeat(32),
      APPLYKESTREL_API_KEY: 'b'.repeat(32),
    });

    expect(config.APPLYKESTREL_API_KEY).toBe('b'.repeat(32));
  });
});
