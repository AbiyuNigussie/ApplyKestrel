import { z } from 'zod';
import { canonicalizeUrl, sha256 } from '@applykestrel/shared';

export type JobSourceKey = 'ethiojobs';
export type ApplicationMethod = 'EMAIL' | 'EXTERNAL_URL' | 'PLATFORM' | 'UNKNOWN';

export interface DiscoveryOptions {
  maxPages: number;
  signal?: AbortSignal;
}

export interface DiscoveredJobReference {
  externalId?: string;
  url: string;
  raw: Record<string, unknown>;
}

export interface NormalizedJob {
  externalId?: string;
  canonicalUrl: string;
  applicationUrl?: string;
  applicationEmail?: string;
  applicationMethod: ApplicationMethod;
  title: string;
  company?: string;
  location?: string;
  employmentType?: string;
  workplaceType?: string;
  categories: string[];
  description: string;
  requirements?: string;
  salaryText?: string;
  publishedAt?: Date;
  expiresAt?: Date;
  explicitlyExpired: boolean;
  raw: Record<string, unknown>;
}

export interface JobSourceAdapter {
  readonly key: JobSourceKey;
  discoverJobs(options: DiscoveryOptions): AsyncIterable<DiscoveredJobReference>;
  getJobDetails(reference: DiscoveredJobReference, signal?: AbortSignal): Promise<NormalizedJob>;
  getApplicationMethod(job: Pick<NormalizedJob, 'applicationEmail' | 'applicationUrl' | 'canonicalUrl'>): ApplicationMethod;
  close?(): Promise<void>;
}

export class SourceError extends Error {
  public constructor(message: string, public readonly retryable: boolean, public readonly code: string) {
    super(message);
    this.name = new.target.name;
  }
}
export class SourceAccessDeniedError extends SourceError {
  public constructor(message: string) { super(message, false, 'SOURCE_ACCESS_DENIED'); }
}
export class SourceLayoutChangedError extends SourceError {
  public constructor(message: string) { super(message, false, 'SOURCE_LAYOUT_CHANGED'); }
}
export class SourceTransientError extends SourceError {
  public constructor(message: string) { super(message, true, 'SOURCE_TRANSIENT'); }
}

export const aiMatchResultSchema = z.object({
  score: z.number().int().min(0).max(100),
  matchedSkills: z.array(z.string().min(1)).max(50),
  missingSkills: z.array(z.string().min(1)).max(50),
  reasoning: z.string().min(1).max(1000),
  recommendation: z.enum(['apply', 'review', 'skip']),
});
export type AiMatchResult = z.infer<typeof aiMatchResultSchema>;

export interface LlmRequest { operation: string; model: string; promptVersion: string; input: unknown }
export interface LlmResponse { output: unknown; inputTokens: number; outputTokens: number; estimatedCost: number; durationMs: number }
export interface LlmProvider { readonly provider: string; complete(request: LlmRequest): Promise<LlmResponse> }

export interface DeterministicMatchInput {
  candidateProfileVersion: number;
  preferredRoles: string[];
  preferredLocations: string[];
  requiredSkills: string[];
  job: NormalizedJob;
}
export interface DeterministicMatchResult { eligible: boolean; reasons: string[] }
export interface DeterministicJobFilter { evaluate(input: DeterministicMatchInput): DeterministicMatchResult }

export interface AiBudgetRequest { operation: string; estimatedTokens: number; estimatedCost: number }
export interface AiBudgetPolicy { authorize(request: AiBudgetRequest): Promise<{ allowed: boolean; reason?: string }> }
export interface MatchCacheKey { candidateProfileVersion: number; jobContentHash: string; model: string; promptVersion: string }
export interface MatchResultCache {
  get(key: MatchCacheKey): Promise<AiMatchResult | undefined>;
  put(key: MatchCacheKey, result: AiMatchResult): Promise<void>;
}

export interface ApplicationStrategy {
  readonly method: ApplicationMethod;
  prepare(applicationId: string): Promise<void>;
}

export const jobDedupeKey = (externalId: string | undefined, url: string): string =>
  externalId ? `id:${externalId}` : `url:${sha256(canonicalizeUrl(url))}`;
