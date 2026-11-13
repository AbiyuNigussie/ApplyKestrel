import type { CandidateCreateInput, CandidateUpdateInput } from '@applykestrel/matching';
import type { GeneratedApplication } from '@applykestrel/applications';
import type { SubmissionCompletion, SubmissionPreview } from '@applykestrel/applications';
import { z } from 'zod';
import type { McpConfig } from './config.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const envelopeSchema = z.object({ data: z.unknown(), meta: z.unknown().optional() });
const artifactSchema = z.object({ id: z.uuid(), type: z.string().regex(/^[A-Z_]+$/), format: z.string(), content: z.string(), contentHash: z.string().min(8) });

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
  approveJob(notificationId: string): Promise<unknown> { return this.request(`/api/agent/notifications/${encodeURIComponent(notificationId)}/approve`, { method: 'POST', body: {} }); }
  claimPreparation(candidateId?: string): Promise<unknown> { return this.request('/api/agent/preparations/claim', { method: 'POST', body: candidateId ? { candidateId } : {} }); }
  getPreparationContext(preparationId: string, leaseToken: string): Promise<unknown> { return this.request(`/api/agent/preparations/${encodeURIComponent(preparationId)}/context`, { method: 'POST', body: { leaseToken } }); }
  savePreparation(preparationId: string, leaseToken: string, generated: GeneratedApplication): Promise<unknown> { return this.request(`/api/agent/preparations/${encodeURIComponent(preparationId)}/complete`, { method: 'POST', body: { leaseToken, ...generated } }); }
  failPreparation(preparationId: string, leaseToken: string, error: string): Promise<unknown> { return this.request(`/api/agent/preparations/${encodeURIComponent(preparationId)}/fail`, { method: 'POST', body: { leaseToken, error } }); }
  getApplication(applicationId: string): Promise<unknown> { return this.request(`/api/applications/${encodeURIComponent(applicationId)}`); }
  listApplications(input: { page: number; pageSize: number; candidateId?: string | undefined; status?: string | undefined }): Promise<unknown> { return this.request(`/api/applications?${this.query(input)}`); }
  getApplicationArtifact(artifactId: string): Promise<unknown> { return this.request(`/api/applications/artifacts/${encodeURIComponent(artifactId)}`); }
  async materializeApplicationArtifact(artifactId: string): Promise<unknown> {
    const artifact = artifactSchema.parse(await this.getApplicationArtifact(artifactId));
    const directory = this.config.APPLYKESTREL_EXPORT_DIR ?? join(tmpdir(), 'applykestrel-exports');
    await mkdir(directory, { recursive: true });
    const extension = artifact.format === 'pdf-base64' ? 'pdf' : 'md';
    const path = join(directory, `${artifact.id}-${artifact.type.toLowerCase()}-${artifact.contentHash.slice(0, 12)}.${extension}`);
    const content = artifact.format === 'pdf-base64' ? Buffer.from(artifact.content, 'base64') : artifact.content;
    await writeFile(path, content, { flag: 'w' });
    return { artifactId: artifact.id, type: artifact.type, format: artifact.format, path, contentHash: artifact.contentHash };
  }
  requestRegeneration(applicationId: string, instructions: string): Promise<unknown> { return this.request(`/api/applications/${encodeURIComponent(applicationId)}/regenerate`, { method: 'POST', body: { instructions } }); }
  acceptApplication(applicationId: string): Promise<unknown> { return this.request(`/api/applications/${encodeURIComponent(applicationId)}/accept`, { method: 'POST', body: {} }); }
  rejectApplication(applicationId: string): Promise<unknown> { return this.request(`/api/applications/${encodeURIComponent(applicationId)}/reject`, { method: 'POST', body: {} }); }
  claimApplicationNotification(): Promise<unknown> { return this.request('/api/agent/application-notifications/claim', { method: 'POST', body: {} }); }
  completeApplicationNotification(id: string, leaseToken: string, externalMessageId?: string): Promise<unknown> { return this.request(`/api/agent/application-notifications/${encodeURIComponent(id)}/complete`, { method: 'POST', body: { leaseToken, ...(externalMessageId ? { externalMessageId } : {}) } }); }
  failApplicationNotification(id: string, leaseToken: string, error: string): Promise<unknown> { return this.request(`/api/agent/application-notifications/${encodeURIComponent(id)}/fail`, { method: 'POST', body: { leaseToken, error } }); }
  requestSubmission(applicationId: string): Promise<unknown> { return this.request(`/api/applications/${encodeURIComponent(applicationId)}/submissions`, { method: 'POST', body: {} }); }
  listSubmissions(applicationId: string): Promise<unknown> { return this.request(`/api/applications/${encodeURIComponent(applicationId)}/submissions`); }
  claimSubmission(): Promise<unknown> { return this.request('/api/agent/submissions/claim', { method: 'POST', body: {} }); }
  getSubmissionContext(attemptId: string, leaseToken: string): Promise<unknown> { return this.request(`/api/agent/submissions/${encodeURIComponent(attemptId)}/context`, { method: 'POST', body: { leaseToken } }); }
  saveSubmissionPreview(attemptId: string, leaseToken: string, preview: SubmissionPreview): Promise<unknown> { return this.request(`/api/agent/submissions/${encodeURIComponent(attemptId)}/preview`, { method: 'POST', body: { leaseToken, preview } }); }
  submissionNeedsInput(attemptId: string, leaseToken: string, questions: string[]): Promise<unknown> { return this.request(`/api/agent/submissions/${encodeURIComponent(attemptId)}/needs-input`, { method: 'POST', body: { leaseToken, questions } }); }
  completeSubmission(attemptId: string, leaseToken: string, completion: SubmissionCompletion): Promise<unknown> { return this.request(`/api/agent/submissions/${encodeURIComponent(attemptId)}/complete`, { method: 'POST', body: { leaseToken, completion } }); }
  failSubmission(attemptId: string, leaseToken: string, error: string, uncertainOutcome: boolean): Promise<unknown> { return this.request(`/api/agent/submissions/${encodeURIComponent(attemptId)}/fail`, { method: 'POST', body: { leaseToken, error, uncertainOutcome } }); }
  confirmSubmission(attemptId: string): Promise<unknown> { return this.request(`/api/submissions/${encodeURIComponent(attemptId)}/confirm`, { method: 'POST', body: {} }); }
  cancelSubmission(attemptId: string): Promise<unknown> { return this.request(`/api/submissions/${encodeURIComponent(attemptId)}/cancel`, { method: 'POST', body: {} }); }
  answerSubmission(attemptId: string, answers: Record<string, string>): Promise<unknown> { return this.request(`/api/submissions/${encodeURIComponent(attemptId)}/answer`, { method: 'POST', body: { answers } }); }
  claimSubmissionNotification(): Promise<unknown> { return this.request('/api/agent/submission-notifications/claim', { method: 'POST', body: {} }); }
  completeSubmissionNotification(id: string, leaseToken: string, externalMessageId?: string): Promise<unknown> { return this.request(`/api/agent/submission-notifications/${encodeURIComponent(id)}/complete`, { method: 'POST', body: { leaseToken, ...(externalMessageId ? { externalMessageId } : {}) } }); }
  failSubmissionNotification(id: string, leaseToken: string, error: string): Promise<unknown> { return this.request(`/api/agent/submission-notifications/${encodeURIComponent(id)}/fail`, { method: 'POST', body: { leaseToken, error } }); }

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
