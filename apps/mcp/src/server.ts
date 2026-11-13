import { createInterface } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { candidateCreateSchema, candidateUpdateSchema } from '@applykestrel/matching';
import { generatedApplicationSchema, submissionCompletionSchema, submissionPreviewSchema } from '@applykestrel/applications';
import { z } from 'zod';
import type { ApplyKestrelClient } from './client.js';

interface JsonRpcRequest { jsonrpc: '2.0'; id?: string | number | undefined; method: string; params?: unknown }
interface ToolDefinition { name: string; description: string; inputSchema: Record<string, unknown>; annotations?: Record<string, boolean> }
interface RegisteredTool { definition: ToolDefinition; schema: z.ZodType; execute: (input: unknown) => Promise<unknown> }

const uuid = z.uuid();
const empty = z.object({}).strict();
const page = { page: z.number().int().min(1).default(1), pageSize: z.number().int().min(1).max(100).default(20) };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const result = (data: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: { data } });
const failure = (error: unknown) => ({ isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : 'Unexpected ApplyKestrel error' }] });

export class ApplyKestrelMcpServer {
  private readonly tools: RegisteredTool[];
  public constructor(client: ApplyKestrelClient) {
    this.tools = [
      this.tool('health', 'Check whether the ApplyKestrel API and its dependencies are healthy.', empty, () => client.health(), readOnly),
      this.tool('start_cycle', 'Start one asynchronous Ethiojobs discovery and deterministic matching cycle for every active candidate.', z.object({ maxPages: z.number().int().min(1).max(100).optional(), maxJobs: z.number().int().min(1).max(1000).optional() }).strict(), (input) => client.startCycle(input), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }),
      this.tool('get_cycle_status', 'Get the status and aggregate statistics for a cycle.', z.object({ cycleId: uuid }).strict(), (input) => client.getCycle(input.cycleId), readOnly),
      this.tool('list_jobs', 'List normalized jobs with pagination and optional filters.', z.object({ ...page, status: z.enum(['ACTIVE', 'EXPIRED', 'REMOVED', 'UNKNOWN']).optional(), source: z.string().min(1).optional(), q: z.string().min(1).max(200).optional() }).strict(), (input) => client.listJobs(input), readOnly),
      this.tool('get_job', 'Get a normalized job by UUID.', z.object({ jobId: uuid }).strict(), (input) => client.getJob(input.jobId), readOnly),
      this.tool('list_candidates', 'List candidate profiles without encrypted personal information.', empty, () => client.listCandidates(), readOnly),
      this.tool('get_candidate', 'Get a complete candidate profile except encrypted personal information.', z.object({ candidateId: uuid }).strict(), (input) => client.getCandidate(input.candidateId), readOnly),
      this.tool('get_candidate_personal_info', 'Retrieve sensitive candidate personal information. Use only when explicitly needed and never echo it unnecessarily.', z.object({ candidateId: uuid }).strict(), (input) => client.getPersonalInfo(input.candidateId), readOnly),
      this.tool('create_candidate', 'Create a candidate profile. Never invent qualifications or personal data.', candidateCreateSchema, (input) => client.createCandidate(input), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }),
      this.tool('update_candidate', 'Update a candidate profile. Never invent qualifications or personal data.', z.object({ candidateId: uuid, profile: candidateUpdateSchema }).strict(), (input) => client.updateCandidate(input.candidateId, input.profile), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('list_opportunities', 'List deterministic eligible or skipped results for a candidate.', z.object({ candidateId: uuid, ...page, outcome: z.enum(['ELIGIBLE', 'SKIPPED']).optional(), reason: z.string().min(1).max(100).optional() }).strict(), ({ candidateId, ...input }) => client.listOpportunities(candidateId, input), readOnly),
      this.tool('claim_notification', 'Lease the next prepared Telegram notification. A lease must be completed or failed after delivery.', z.object({ candidateId: uuid.optional() }).strict(), (input) => client.claimNotification(input.candidateId), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }),
      this.tool('complete_notification', 'Mark a leased notification delivered after Telegram send succeeds.', z.object({ notificationId: uuid, leaseToken: z.string().min(20), externalMessageId: z.string().min(1).max(300).optional() }).strict(), (input) => client.completeNotification(input.notificationId, input.leaseToken, input.externalMessageId), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('fail_notification', 'Release or fail a leased notification after Telegram send fails.', z.object({ notificationId: uuid, leaseToken: z.string().min(20), error: z.string().min(1).max(2000) }).strict(), (input) => client.failNotification(input.notificationId, input.leaseToken, input.error), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('dismiss_job', 'Permanently dismiss the candidate/job pair represented by a notification.', z.object({ notificationId: uuid }).strict(), (input) => client.dismissJob(input.notificationId), { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }),
      this.tool('approve_job', 'Approve an eligible Telegram job notification and create an idempotent preparation task.', z.object({ notificationId: uuid }).strict(), (input) => client.approveJob(input.notificationId), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('claim_preparation', 'Lease the next approved application that needs an OpenClaw-generated tailored CV and cover letter.', z.object({ candidateId: uuid.optional() }).strict(), (input) => client.claimPreparation(input.candidateId), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }),
      this.tool('get_preparation_context', 'Retrieve the evidence-bounded candidate and job context for a leased preparation.', z.object({ preparationId: uuid, leaseToken: z.string().min(20) }).strict(), (input) => client.getPreparationContext(input.preparationId, input.leaseToken), { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('save_preparation', 'Save an OpenClaw-generated CV and cover letter. Every factual claim must reference supplied candidate evidence and no qualifications may be invented.', z.object({ preparationId: uuid, leaseToken: z.string().min(20), generated: generatedApplicationSchema }).strict(), (input) => client.savePreparation(input.preparationId, input.leaseToken, input.generated), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('fail_preparation', 'Release or fail a preparation lease after OpenClaw generation fails.', z.object({ preparationId: uuid, leaseToken: z.string().min(20), error: z.string().min(1).max(2000) }).strict(), (input) => client.failPreparation(input.preparationId, input.leaseToken, input.error), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('get_application', 'Get an application, its preparation history, and stored artifacts.', z.object({ applicationId: uuid }).strict(), (input) => client.getApplication(input.applicationId), readOnly),
      this.tool('list_applications', 'List applications with optional candidate and lifecycle filters.', z.object({ ...page, candidateId: uuid.optional(), status: z.enum(['DISCOVERED', 'MATCHED', 'APPROVED', 'PREPARED', 'SUBMITTING', 'SUBMITTED', 'FAILED', 'SKIPPED', 'NEEDS_REVIEW']).optional() }).strict(), (input) => client.listApplications(input), readOnly),
      this.tool('get_application_artifact', 'Retrieve a tailored CV or cover-letter artifact for Telegram review.', z.object({ artifactId: uuid }).strict(), (input) => client.getApplicationArtifact(input.artifactId), readOnly),
      this.tool('materialize_application_artifact', 'Materialize one validated application artifact into the configured controlled export directory for Gmail attachment or browser upload.', z.object({ artifactId: uuid }).strict(), (input) => client.materializeApplicationArtifact(input.artifactId), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('request_regeneration', 'Create a new preparation version using explicit user revision instructions.', z.object({ applicationId: uuid, instructions: z.string().trim().min(1).max(5000) }).strict(), (input) => client.requestRegeneration(input.applicationId, input.instructions), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }),
      this.tool('accept_prepared_application', 'Record that the user reviewed and accepted a prepared package. This does not submit it.', z.object({ applicationId: uuid }).strict(), (input) => client.acceptApplication(input.applicationId), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('reject_application', 'Reject a prepared application and permanently exclude the candidate/job pair.', z.object({ applicationId: uuid }).strict(), (input) => client.rejectApplication(input.applicationId), { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }),
      this.tool('claim_prepared_notification', 'Lease a durable Telegram notification for a completed application package.', empty, () => client.claimApplicationNotification(), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }),
      this.tool('complete_prepared_notification', 'Acknowledge successful Telegram delivery of a prepared package.', z.object({ notificationId: uuid, leaseToken: z.string().min(20), externalMessageId: z.string().min(1).max(300).optional() }).strict(), (input) => client.completeApplicationNotification(input.notificationId, input.leaseToken, input.externalMessageId), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('fail_prepared_notification', 'Release or fail a prepared-package notification after Telegram delivery fails.', z.object({ notificationId: uuid, leaseToken: z.string().min(20), error: z.string().min(1).max(2000) }).strict(), (input) => client.failApplicationNotification(input.notificationId, input.leaseToken, input.error), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('request_submission', 'After package acceptance, create an idempotent OpenClaw submission task. This does not authorize the final send or submit action.', z.object({ applicationId: uuid }).strict(), (input) => client.requestSubmission(input.applicationId), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('list_submissions', 'List submission attempts and their audit state for an application.', z.object({ applicationId: uuid }).strict(), (input) => client.listSubmissions(input.applicationId), readOnly),
      this.tool('claim_submission', 'Lease the next submission task. PREPARE may only compose or fill; EXECUTE may act only after final Telegram confirmation.', empty, () => client.claimSubmission(), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }),
      this.tool('get_submission_context', 'Get the bounded candidate, job, artifacts, answers, and safety constraints for a leased submission.', z.object({ attemptId: uuid, leaseToken: z.string().min(20) }).strict(), (input) => client.getSubmissionContext(input.attemptId, input.leaseToken), { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('save_submission_preview', 'Save the exact Gmail or browser-form preview for final Telegram confirmation. Do not perform the external action first.', z.object({ attemptId: uuid, leaseToken: z.string().min(20), preview: submissionPreviewSchema }).strict(), (input) => client.saveSubmissionPreview(input.attemptId, input.leaseToken, input.preview), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('submission_needs_input', 'Pause a submission and ask the user questions that cannot be answered from candidate evidence.', z.object({ attemptId: uuid, leaseToken: z.string().min(20), questions: z.array(z.string().trim().min(1).max(2000)).min(1).max(50) }).strict(), (input) => client.submissionNeedsInput(input.attemptId, input.leaseToken, input.questions), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('complete_submission', 'Record a confirmed Gmail or form submission and its external confirmation.', z.object({ attemptId: uuid, leaseToken: z.string().min(20), completion: submissionCompletionSchema }).strict(), (input) => client.completeSubmission(input.attemptId, input.leaseToken, input.completion), { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }),
      this.tool('fail_submission', 'Record submission failure. Set uncertainOutcome when an external action may have succeeded; it will never be automatically retried.', z.object({ attemptId: uuid, leaseToken: z.string().min(20), error: z.string().trim().min(1).max(2000), uncertainOutcome: z.boolean().default(false) }).strict(), (input) => client.failSubmission(input.attemptId, input.leaseToken, input.error, input.uncertainOutcome), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('confirm_submission', 'Handle the explicit Telegram Submit callback for the exact saved preview.', z.object({ attemptId: uuid }).strict(), (input) => client.confirmSubmission(input.attemptId), { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }),
      this.tool('cancel_submission', 'Cancel a submission before it is externally submitted.', z.object({ attemptId: uuid }).strict(), (input) => client.cancelSubmission(input.attemptId), { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }),
      this.tool('answer_submission', 'Save explicit user answers for an awaiting submission and requeue preparation.', z.object({ attemptId: uuid, answers: z.record(z.string().trim().min(1).max(500), z.string().max(10_000)) }).strict(), (input) => client.answerSubmission(input.attemptId, input.answers), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('claim_submission_notification', 'Lease the next submission preview, input request, or result Telegram notification.', empty, () => client.claimSubmissionNotification(), { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }),
      this.tool('complete_submission_notification', 'Acknowledge successful Telegram delivery of a submission notification.', z.object({ notificationId: uuid, leaseToken: z.string().min(20), externalMessageId: z.string().min(1).max(300).optional() }).strict(), (input) => client.completeSubmissionNotification(input.notificationId, input.leaseToken, input.externalMessageId), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      this.tool('fail_submission_notification', 'Release or fail a submission notification after Telegram delivery fails.', z.object({ notificationId: uuid, leaseToken: z.string().min(20), error: z.string().min(1).max(2000) }).strict(), (input) => client.failSubmissionNotification(input.notificationId, input.leaseToken, input.error), { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
    ];
  }

  async serve(): Promise<void> {
    const lines = createInterface({ input: stdin, crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line.trim()) continue;
      try {
        const request = this.parseRequest(JSON.parse(line) as unknown);
        const response = await this.handleRequest(request);
        if (request.id !== undefined && response !== undefined) this.write({ jsonrpc: '2.0', id: request.id, result: response });
      } catch (error) {
        const id = this.requestId(line);
        if (id !== undefined) this.write({ jsonrpc: '2.0', id, error: { code: -32603, message: error instanceof Error ? error.message : 'Internal error' } });
      }
    }
  }

  private tool<T extends z.ZodType>(name: string, description: string, schema: T, execute: (input: z.infer<T>) => Promise<unknown>, annotations: Record<string, boolean>): RegisteredTool {
    return { definition: { name, description, inputSchema: z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }), annotations }, schema, execute: execute as (input: unknown) => Promise<unknown> };
  }

  async handleRequest(value: unknown): Promise<unknown> {
    const request = this.parseRequest(value);
    if (request.method === 'initialize') {
      const requested = z.looseObject({ protocolVersion: z.string() }).parse(request.params);
      const supported = new Set(['2024-11-05', '2025-03-26', '2025-06-18']);
      return { protocolVersion: supported.has(requested.protocolVersion) ? requested.protocolVersion : '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'applykestrel', version: '0.1.0' } };
    }
    if (request.method === 'ping') return {};
    if (request.method === 'tools/list') return { tools: this.tools.map((tool) => tool.definition) };
    if (request.method === 'tools/call') {
      const call = z.object({ name: z.string(), arguments: z.unknown().optional() }).parse(request.params);
      const tool = this.tools.find((candidate) => candidate.definition.name === call.name);
      if (!tool) throw new Error(`Unknown tool: ${call.name}`);
      try { return result(await tool.execute(tool.schema.parse(call.arguments ?? {}))); } catch (error) { return failure(error); }
    }
    if (request.method.startsWith('notifications/')) return undefined;
    throw new Error(`Unsupported MCP method: ${request.method}`);
  }

  private parseRequest(value: unknown): JsonRpcRequest { return z.object({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.unknown().optional() }).parse(value); }
  private requestId(line: string): string | number | undefined {
    try { return z.object({ id: z.union([z.string(), z.number()]).optional() }).parse(JSON.parse(line) as unknown).id; } catch { return undefined; }
  }
  private write(value: unknown): void {
    const serialized = JSON.stringify(value);
    stdout.write(`${serialized}\n`);
  }
}
