import type { PrismaService } from '@applykestrel/database';
import type { Queue } from 'bullmq';

export interface DiscoveryJobData { executionId: string; maxPages: number }
export interface MatchingJobData { executionId: string; candidateId: string; jobIds?: string[]; maxJobs: number }
export type WebhookJobData = { kind: 'delivery'; deliveryId: string } | { kind: 'reconcile' };
export type OpenClawWebhookEvent = 'cycle.completed' | 'preparation.requested' | 'application.prepared' | 'submission.requested' | 'submission.awaiting_confirmation' | 'submission.confirmed' | 'submission.completed';

export interface OpenClawHookPayload {
  message: string;
  name: 'ApplyKestrel';
  agentId: string;
  sessionMode: 'isolated';
  idempotencyKey: string;
  waitForCompletion: false;
  deliver: false;
}

export function buildOpenClawHookPayload(eventType: OpenClawWebhookEvent, aggregateId: string, agentId: string): OpenClawHookPayload {
  const instructions: Record<OpenClawWebhookEvent, string> = {
    'cycle.completed': `ApplyKestrel cycle ${aggregateId} reached a terminal state. Use get_cycle_status, then drain claim_notification until it returns null. Deliver and acknowledge each notification exactly as required by the ApplyKestrel skill.`,
    'preparation.requested': `ApplyKestrel preparation ${aggregateId} is ready. Drain claim_preparation until it returns null. Generate only evidence-supported application materials and save or fail each lease exactly as required by the ApplyKestrel skill.`,
    'application.prepared': `ApplyKestrel preparation ${aggregateId} completed. Drain claim_prepared_notification until it returns null. Send every prepared package to Telegram with its review actions and acknowledge each delivery.`,
    'submission.requested': `ApplyKestrel submission ${aggregateId} needs preparation. Drain claim_submission until it returns null. Prepare Gmail or browser form data without performing the final external action. Save a preview or request user input.`,
    'submission.awaiting_confirmation': `ApplyKestrel submission ${aggregateId} has a preview awaiting confirmation. Drain claim_submission_notification and deliver every message with its buttons, then acknowledge delivery.`,
    'submission.confirmed': `ApplyKestrel submission ${aggregateId} received final Telegram confirmation. Drain claim_submission until it returns null. Perform only the confirmed Gmail send or final browser submission, then record its result.`,
    'submission.completed': `ApplyKestrel submission ${aggregateId} reached a terminal result. Drain claim_submission_notification and deliver every result message, then acknowledge delivery.`,
  };
  return {
    message: instructions[eventType],
    name: 'ApplyKestrel',
    agentId,
    sessionMode: 'isolated',
    idempotencyKey: `${eventType}:${aggregateId}`,
    waitForCompletion: false,
    deliver: false,
  };
}

export const isRetryableWebhookStatus = (status: number): boolean => status === 408 || status === 429 || status >= 500;

export const webhookRetryDelay = (attempt: number, baseDelayMs: number): number =>
  Math.min(baseDelayMs * (2 ** Math.max(0, attempt - 1)), 15 * 60 * 1000);

export interface WebhookHttpResult { ok: boolean; status: number }
export type WebhookFetch = (url: string, init: RequestInit) => Promise<WebhookHttpResult>;

export const postOpenClawWebhook = async (
  url: string,
  token: string,
  payload: OpenClawHookPayload,
  timeoutMs: number,
  request: WebhookFetch = fetch,
): Promise<WebhookHttpResult> => request(url, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': payload.idempotencyKey,
  },
  body: JSON.stringify(payload),
  signal: AbortSignal.timeout(timeoutMs),
});

export interface DiscoveryScheduleOptions {
  enabled: boolean;
  baseUrl: string;
  maxPages: number;
  dedupWindowSeconds: number;
}

export interface MatchingScheduleOptions {
  maxJobs: number;
  dedupWindowSeconds: number;
  scope?: string;
}

export class SchedulingError extends Error {
  public constructor(message: string, public readonly code: 'SOURCE_DISABLED' | 'CANDIDATE_NOT_FOUND' | 'CANDIDATE_INACTIVE' | 'QUEUE_ERROR') {
    super(message);
    this.name = 'SchedulingError';
  }
}

export async function scheduleDiscovery(prisma: PrismaService, queue: Queue<DiscoveryJobData>, options: DiscoveryScheduleOptions) {
  if (!options.enabled) throw new SchedulingError('Live Ethiojobs discovery is disabled', 'SOURCE_DISABLED');
  const bucket = Math.floor(Date.now() / (options.dedupWindowSeconds * 1000));
  const queueJobId = `ethiojobs-${String(bucket)}`;
  const existing = await prisma.agentExecution.findUnique({ where: { queueJobId } });
  if (existing) return existing;
  const source = await prisma.jobSource.upsert({
    where: { key: 'ethiojobs' },
    create: { key: 'ethiojobs', name: 'Ethiojobs', baseUrl: options.baseUrl, enabled: true },
    update: { baseUrl: options.baseUrl, enabled: true },
  });
  let execution;
  try {
    execution = await prisma.agentExecution.create({ data: { sourceId: source.id, operation: 'JOB_DISCOVERY', queueJobId, status: 'QUEUED' } });
  } catch (error) {
    const raced = await prisma.agentExecution.findUnique({ where: { queueJobId } });
    if (raced) return raced;
    throw error;
  }
  try {
    await queue.add('discover-source', { executionId: execution.id, maxPages: options.maxPages }, { jobId: queueJobId, attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 100, removeOnFail: 100 });
  } catch (error) {
    await prisma.agentExecution.update({ where: { id: execution.id }, data: { status: 'FAILED', completedAt: new Date(), errorCode: 'QUEUE_ERROR' } });
    throw new SchedulingError(error instanceof Error ? error.message : 'Discovery queue failed', 'QUEUE_ERROR');
  }
  return execution;
}

export async function scheduleMatching(prisma: PrismaService, queue: Queue<MatchingJobData>, candidateId: string, options: MatchingScheduleOptions, jobIds?: string[]) {
  const candidate = await prisma.candidate.findUnique({ where: { id: candidateId } });
  if (!candidate) throw new SchedulingError('Candidate not found', 'CANDIDATE_NOT_FOUND');
  if (!candidate.active) throw new SchedulingError('Candidate is inactive', 'CANDIDATE_INACTIVE');
  const bucket = Math.floor(Date.now() / (options.dedupWindowSeconds * 1000));
  const scope = options.scope ? `-${options.scope}` : '';
  const queueJobId = `match-${candidateId}-${String(candidate.profileVersion)}-${String(bucket)}${scope}`;
  const existing = await prisma.agentExecution.findUnique({ where: { queueJobId } });
  if (existing) return existing;
  let execution;
  try {
    execution = await prisma.agentExecution.create({ data: { candidateId, operation: 'JOB_MATCHING', queueJobId, status: 'QUEUED' } });
  } catch (error) {
    const raced = await prisma.agentExecution.findUnique({ where: { queueJobId } });
    if (raced) return raced;
    throw error;
  }
  try {
    const data: MatchingJobData = { executionId: execution.id, candidateId, maxJobs: options.maxJobs, ...(jobIds ? { jobIds } : {}) };
    await queue.add('match-candidate', data, { jobId: queueJobId, attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnComplete: 100, removeOnFail: 100 });
  } catch (error) {
    await prisma.agentExecution.update({ where: { id: execution.id }, data: { status: 'FAILED', completedAt: new Date(), errorCode: 'QUEUE_ERROR' } });
    throw new SchedulingError(error instanceof Error ? error.message : 'Matching queue failed', 'QUEUE_ERROR');
  }
  return execution;
}
