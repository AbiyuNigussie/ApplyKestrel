import { describe, expect, it } from 'vitest';
import { buildOpenClawHookPayload, isRetryableWebhookStatus, postOpenClawWebhook, webhookRetryDelay } from './index.js';

describe('OpenClaw webhook helpers', () => {
  it('builds an isolated idempotent wake request without direct delivery', () => {
    const payload = buildOpenClawHookPayload('cycle.completed', '00000000-0000-4000-8000-000000000001', 'main');

    expect(payload).toMatchObject({
      agentId: 'main',
      sessionMode: 'isolated',
      deliver: false,
      idempotencyKey: 'cycle.completed:00000000-0000-4000-8000-000000000001',
    });
  });

  it('retries transient HTTP responses only', () => {
    expect(isRetryableWebhookStatus(429)).toBe(true);
    expect(isRetryableWebhookStatus(503)).toBe(true);
    expect(isRetryableWebhookStatus(401)).toBe(false);
  });

  it('builds a submission confirmation wake-up for the dedicated agent', () => {
    const payload = buildOpenClawHookPayload('submission.confirmed', '00000000-0000-4000-8000-000000000003', 'applykestrel');
    expect(payload.agentId).toBe('applykestrel');
    expect(payload.idempotencyKey).toBe('submission.confirmed:00000000-0000-4000-8000-000000000003');
    expect(payload.message).toContain('final Telegram confirmation');
  });

  it('uses capped exponential backoff', () => {
    expect(webhookRetryDelay(1, 1_000)).toBe(1_000);
    expect(webhookRetryDelay(3, 1_000)).toBe(4_000);
    expect(webhookRetryDelay(20, 1_000)).toBe(900_000);
  });

  it('posts the documented authenticated OpenClaw agent-hook contract', async () => {
    const payload = buildOpenClawHookPayload('application.prepared', '00000000-0000-4000-8000-000000000002', 'main');
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const result = await postOpenClawWebhook('http://127.0.0.1:18789/hooks/agent', 's'.repeat(32), payload, 10_000, (url, init) => {
      capturedUrl = url;
      capturedInit = init;
      return Promise.resolve({ ok: true, status: 200 });
    });

    expect(result).toEqual({ ok: true, status: 200 });
    expect(capturedUrl).toBe('http://127.0.0.1:18789/hooks/agent');
    expect(capturedInit?.method).toBe('POST');
    expect(capturedInit?.headers).toMatchObject({
      Authorization: `Bearer ${'s'.repeat(32)}`,
      'Idempotency-Key': payload.idempotencyKey,
    });
    const body = capturedInit?.body;
    expect(typeof body).toBe('string');
    if (typeof body !== 'string') throw new Error('Expected a JSON request body');
    expect(JSON.parse(body) as unknown).toMatchObject({ agentId: 'main', sessionMode: 'isolated', deliver: false });
  });
});
