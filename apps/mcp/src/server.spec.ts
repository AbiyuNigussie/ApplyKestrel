import { describe, expect, it, vi } from 'vitest';
import { ApplyKestrelClient } from './client.js';
import { ApplyKestrelMcpServer } from './server.js';

const config = { APPLYKESTREL_API_URL: 'http://localhost:3000', APPLYKESTREL_API_KEY: 'a'.repeat(32), APPLYKESTREL_MCP_TIMEOUT_MS: 1000 };

describe('ApplyKestrelMcpServer', () => {
  it('advertises cycle, profile, opportunity, and notification tools', async () => {
    const server = new ApplyKestrelMcpServer(new ApplyKestrelClient(config, vi.fn<typeof fetch>()));
    const response = await server.handleRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) as { tools: Array<{ name: string }> };
    expect(response.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([
      'start_cycle', 'get_cycle_status', 'list_candidates', 'get_candidate_personal_info',
      'list_opportunities', 'claim_notification', 'complete_notification', 'dismiss_job',
      'approve_job', 'claim_preparation', 'save_preparation', 'claim_prepared_notification',
      'request_submission', 'claim_submission', 'save_submission_preview', 'confirm_submission',
      'complete_submission', 'claim_submission_notification',
    ]));
  });

  it('validates tool arguments before calling the API', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const server = new ApplyKestrelMcpServer(new ApplyKestrelClient(config, fetcher));
    const response = await server.handleRequest({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_job', arguments: { jobId: 'not-a-uuid' } } }) as { isError: boolean };
    expect(response.isError).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
