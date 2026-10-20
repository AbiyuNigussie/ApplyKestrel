import type { CandidateCreateInput, CandidateUpdateInput } from '@applykestrel/matching';
import { z } from 'zod';
import type { McpConfig } from './config.js';

const envelopeSchema = z.object({ data: z.unknown(), meta: z.unknown().optional() });

export class ApplyKestrelClient {
  public constructor(private readonly config: McpConfig, private readonly fetcher: typeof fetch = fetch) {}

  health(): Promise<unknown> { return this.request('/api/health'); }
  startCycle(input: { maxPages?: number | undefined; maxJobs?: number | undefined }): Promise<unknown> { return this.request('/api/cycles', { method: 'POST', body: input }); }
  getCycle(id: string): Promise<unknown> { return this.request(`/api/cycles/${encodeURIComponent(id)}`); }
  getJob(id: string): Promise<unknown> { return this.request(`/api/jobs/${encodeURIComponent(id)}`); }
  listJobs(input: { page: number; pageSize: number; status?: string | undefined; source?: string | undefined; q?: string | undefined }): Promise<unknown> { return this.request(`/api/jobs?${this.query(input)}`); }
  listCandidates(): Promise<unknown> { return this.request('/api/candidates'); }
  getCandidate(id: string): Promise<unknown> { return this.request(`/api/candidates/${encodeURIComponent(id)}`); }
  getPersonalInfo(id: string): Promise<unknown> { return this.request(`/api/candidates/${encodeURIComponent(id)}/personal-info`); }
  createCandidate(input: CandidateCreateInput): Promise<unknown> { return this.request('/api/candidates', { method: 'POST', body: input }); }
  updateCandidate(id: string, input: CandidateUpdateInput): Promise<unknown> { return this.request(`/api/candidates/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }); }
  listOpportunities(candidateId: string, input: { page: number; pageSize: number; outcome?: string | undefined; reason?: string | undefined }): Promise<unknown> { return this.request(`/api/candidates/${encodeURIComponent(candidateId)}/opportunities?${this.query(input)}`); }
  claimNotification(candidateId?: string): Promise<unknown> { return this.request('/api/agent/notifications/claim', { method: 'POST', body: candidateId ? { candidateId } : {} }); }
  completeNotification(id: string, leaseToken: string, externalMessageId?: string): Promise<unknown> { return this.request(`/api/agent/notifications/${encodeURIComponent(id)}/complete`, { method: 'POST', body: { leaseToken, ...(externalMessageId ? { externalMessageId } : {}) } }); }
  failNotification(id: string, leaseToken: string, error: string): Promise<unknown> { return this.request(`/api/agent/notifications/${encodeURIComponent(id)}/fail`, { method: 'POST', body: { leaseToken, error } }); }
  dismissJob(notificationId: string): Promise<unknown> { return this.request(`/api/agent/notifications/${encodeURIComponent(notificationId)}/dismiss`, { method: 'POST', body: {} }); }

  private query(values: object): string {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) if (value !== undefined) query.set(key, String(value));
    return query.toString();
  }

  private async request(path: string, options: { method?: string; body?: unknown } = {}): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); }, this.config.APPLYKESTREL_MCP_TIMEOUT_MS);
    try {
      const response = await this.fetcher(new URL(path, this.config.APPLYKESTREL_API_URL), {
        method: options.method ?? 'GET',
        headers: { authorization: `Bearer ${this.config.APPLYKESTREL_API_KEY}`, accept: 'application/json', ...(options.body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: controller.signal,
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message = z.object({ error: z.object({ message: z.string() }) }).safeParse(payload);
        throw new Error(message.success ? message.data.error.message : `ApplyKestrel API returned HTTP ${String(response.status)}`);
      }
      return envelopeSchema.parse(payload).data;
    } finally {
      clearTimeout(timeout);
    }
  }
}
