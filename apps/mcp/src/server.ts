import { createInterface } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { candidateCreateSchema, candidateUpdateSchema } from '@applykestrel/matching';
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
