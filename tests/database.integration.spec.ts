import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '@applykestrel/database';
import { jobDedupeKey } from '@applykestrel/core';
import { ApplicationsService } from '../apps/api/src/applications.service.js';
import { ApplicationNotificationsService } from '../apps/api/src/application-notifications.service.js';
import { CandidateCryptoService } from '../apps/api/src/candidate-crypto.service.js';
import { SubmissionNotificationsService } from '../apps/api/src/submission-notifications.service.js';
import { SubmissionsService } from '../apps/api/src/submissions.service.js';

const testUrl = process.env.TEST_DATABASE_URL;
const prisma = new PrismaService(testUrl ? { datasources: { db: { url: testUrl } } } : undefined);
const integration = describe.skipIf(!testUrl);
let sourceId = '';

integration('job persistence', () => {
  beforeAll(async () => {
    const staleSources = await prisma.jobSource.findMany({ where: { key: { startsWith: 'test-' } }, select: { id: true } });
    const staleSourceIds = staleSources.map(({ id }) => id);
    if (staleSourceIds.length > 0) {
      await prisma.job.deleteMany({ where: { sourceId: { in: staleSourceIds } } });
      await prisma.jobSource.deleteMany({ where: { id: { in: staleSourceIds } } });
    }
    const source = await prisma.jobSource.create({
      data: { key: `test-${String(Date.now())}`, name: 'Fixture Source', baseUrl: 'https://example.test', enabled: true },
    });
    sourceId = source.id;
  });

  afterAll(async () => {
    if (sourceId) {
      await prisma.job.deleteMany({ where: { sourceId } });
      await prisma.jobSource.delete({ where: { id: sourceId } });
    }
    await prisma.$disconnect();
  });

  it('upserts a source job without creating duplicates and versions raw snapshots', async () => {
    const dedupeKey = jobDedupeKey('fixture-1', 'https://example.test/job/fixture-1');
    const base = {
      sourceId,
      dedupeKey,
      externalId: 'fixture-1',
      canonicalUrl: 'https://example.test/job/fixture-1',
      title: 'Backend Engineer',
      categories: ['Software'],
      description: 'Build APIs',
      contentHash: 'normalized-v1',
    };
    const first = await prisma.job.upsert({ where: { sourceId_dedupeKey: { sourceId, dedupeKey } }, create: base, update: base });
    const second = await prisma.job.upsert({ where: { sourceId_dedupeKey: { sourceId, dedupeKey } }, create: base, update: { ...base, title: 'Senior Backend Engineer' } });
    await prisma.jobSnapshot.createMany({
      data: [
        { jobId: first.id, contentHash: 'raw-v1', rawPayload: { title: 'Backend Engineer' } },
        { jobId: first.id, contentHash: 'raw-v1', rawPayload: { title: 'Backend Engineer' } },
      ],
      skipDuplicates: true,
    });
    expect(second.id).toBe(first.id);
    expect(await prisma.job.count({ where: { sourceId, dedupeKey } })).toBe(1);
    expect(await prisma.jobSnapshot.count({ where: { jobId: first.id } })).toBe(1);
  });

  it('enforces deterministic cache, notification, and permanent-exclusion idempotency', async () => {
    const candidate = await prisma.candidate.create({ data: { displayName: 'Fixture Candidate', preferredRoles: [], preferredLocations: [] } });
    try {
      const job = await prisma.job.create({ data: { sourceId, dedupeKey: `id:exclusion-${String(Date.now())}`, externalId: `exclusion-${String(Date.now())}`, canonicalUrl: 'https://example.test/job/exclusion', title: 'Excluded role', categories: ['Software'], description: 'Fixture', contentHash: 'exclusion-v1' } });
      await prisma.jobMatch.createMany({ data: [
        { candidateId: candidate.id, jobId: job.id, profileVersion: 1, jobContentHash: job.contentHash, rulesVersion: 'deterministic-v1', outcome: 'ELIGIBLE', fitSignals: [], matchedSkills: [], rejectionReasons: [] },
        { candidateId: candidate.id, jobId: job.id, profileVersion: 1, jobContentHash: job.contentHash, rulesVersion: 'deterministic-v1', outcome: 'ELIGIBLE', fitSignals: [], matchedSkills: [], rejectionReasons: [] },
      ], skipDuplicates: true });
      const match = await prisma.jobMatch.findFirstOrThrow({ where: { candidateId: candidate.id, jobId: job.id } });
      await prisma.jobNotification.createMany({ data: [
        { candidateId: candidate.id, jobId: job.id, matchId: match.id, target: 'telegram-target' },
        { candidateId: candidate.id, jobId: job.id, matchId: match.id, target: 'telegram-target' },
      ], skipDuplicates: true });
      await prisma.candidateJobExclusion.createMany({ data: [
        { candidateId: candidate.id, jobId: job.id, reasonType: 'FILTER', reasons: ['MISSING_REQUIRED_SKILL'] },
        { candidateId: candidate.id, jobId: job.id, reasonType: 'FILTER', reasons: ['MISSING_REQUIRED_SKILL'] },
      ], skipDuplicates: true });
      expect(await prisma.candidateJobExclusion.count({ where: { candidateId: candidate.id, jobId: job.id } })).toBe(1);
      expect(await prisma.jobMatch.count({ where: { candidateId: candidate.id, jobId: job.id } })).toBe(1);
      expect(await prisma.jobNotification.count({ where: { candidateId: candidate.id, jobId: job.id } })).toBe(1);
    } finally {
      await prisma.candidate.delete({ where: { id: candidate.id } });
    }
  });

  it('prepares an approved application and creates a durable review notification', async () => {
    process.env.DATABASE_URL = testUrl;
    process.env.DISCOVERY_API_KEY ??= 'integration-test-key-at-least-32-characters';
    process.env.APP_API_KEY ??= 'integration-test-key-at-least-32-characters';
    process.env.OPENCLAW_TELEGRAM_TARGET ??= 'integration-telegram-target';
    const applications = new ApplicationsService(prisma, { enqueue: () => Promise.resolve() });
    const applicationNotifications = new ApplicationNotificationsService(prisma);
    const submissions = new SubmissionsService(prisma, new CandidateCryptoService(), { enqueue: () => Promise.resolve() });
    const submissionNotifications = new SubmissionNotificationsService(prisma);
    const candidate = await prisma.candidate.create({ data: {
      displayName: 'Preparation Candidate', professionalSummary: 'Backend engineer with 5 years of experience.', preferredRoles: ['Backend Engineer'], preferredLocations: [], telegramTarget: 'integration-telegram-target',
      skills: { create: [{ name: 'TypeScript' }] },
      experience: { create: [{ company: 'Acme', title: 'Backend Engineer', description: 'Built APIs for 5 years.', skills: ['TypeScript'], startedAt: new Date('2020-01-01') }] },
      education: { create: [{ institution: 'University', degree: 'BSc', field: 'Computer Science' }] },
    }, include: { skills: true, experience: true } });
    const job = await prisma.job.create({ data: { sourceId, dedupeKey: `id:preparation-${String(Date.now())}`, externalId: `preparation-${String(Date.now())}`, canonicalUrl: 'https://example.test/job/preparation', applicationUrl: 'https://example.test/apply', title: 'Backend Engineer', company: 'Example', categories: ['Software'], description: 'Build TypeScript APIs', contentHash: 'preparation-v1', applicationMethod: 'EXTERNAL_URL' } });
    try {
      const match = await prisma.jobMatch.create({ data: { candidateId: candidate.id, jobId: job.id, profileVersion: candidate.profileVersion, jobContentHash: job.contentHash, rulesVersion: 'deterministic-v1', outcome: 'ELIGIBLE', fitSignals: ['SKILL:typescript'], matchedSkills: ['typescript'], rejectionReasons: [] } });
      const notification = await prisma.jobNotification.create({ data: { candidateId: candidate.id, jobId: job.id, matchId: match.id, target: 'integration-telegram-target' } });
      await applications.approveNotification(notification.id);
      const claim = await applications.claimPreparation(candidate.id);
      if (!claim) throw new Error('Expected a preparation lease');
      await applications.preparationContext(claim.preparationId, claim.leaseToken);
      const skill = candidate.skills[0]; const experience = candidate.experience[0];
      if (!skill || !experience) throw new Error('Preparation fixture is incomplete');
      const completed = await applications.completePreparation(claim.preparationId, claim.leaseToken, {
        professionalSummary: 'Backend engineer with 5 years of experience.',
        skills: [{ skillId: skill.id, name: skill.name }],
        experience: [{ experienceId: experience.id, company: experience.company, title: experience.title, tailoredBullets: [{ text: 'Built TypeScript APIs for 5 years.', evidenceIds: [experience.id, skill.id] }] }],
        coverLetter: { body: 'I am applying for this backend role because my TypeScript API experience closely matches your requirements and I would welcome the opportunity to contribute to the team.', evidenceIds: [experience.id, skill.id] },
        model: { provider: 'openclaw', modelId: 'integration-model', inputTokens: 100, outputTokens: 50 },
      });
      expect(completed).toMatchObject({ status: 'PREPARED' });
      const application = await prisma.application.findUniqueOrThrow({ where: { candidateId_jobId: { candidateId: candidate.id, jobId: job.id } }, include: { artifacts: true, preparations: { include: { aiUsage: true } } } });
      expect(application.status).toBe('PREPARED');
      expect(application.artifacts).toHaveLength(4);
      expect(application.artifacts.filter((artifact) => artifact.format === 'pdf-base64')).toHaveLength(2);
      expect(application.preparations[0]?.aiUsage).toHaveLength(1);
      const reviewClaim = await applicationNotifications.claim();
      if (!reviewClaim) throw new Error('Expected an application notification lease');
      expect(reviewClaim.artifacts).toHaveLength(4);
      await expect(applicationNotifications.complete(reviewClaim.notificationId, reviewClaim.leaseToken, 'telegram-message')).resolves.toMatchObject({ status: 'SENT' });
      await applications.accept(application.id);
      await submissions.request(application.id);
      const prepareSubmission = await submissions.claim() as { attemptId: string; leaseToken: string; phase: string } | null;
      if (!prepareSubmission) throw new Error('Expected a submission preparation lease');
      expect(prepareSubmission.phase).toBe('PREPARE');
      await submissions.context(prepareSubmission.attemptId, prepareSubmission.leaseToken);
      await submissions.savePreview(prepareSubmission.attemptId, prepareSubmission.leaseToken, { method: 'EXTERNAL_URL', summary: 'Form is filled and ready.', form: { url: 'https://example.test/apply', fields: [], unresolvedQuestions: [] } });
      const previewNotification = await submissionNotifications.claim() as { notificationId: string; leaseToken: string } | null;
      if (!previewNotification) throw new Error('Expected a submission preview notification');
      await submissionNotifications.complete(previewNotification.notificationId, previewNotification.leaseToken, 'preview-message');
      await submissions.confirm(prepareSubmission.attemptId);
      const executeSubmission = await submissions.claim() as { attemptId: string; leaseToken: string; phase: string } | null;
      if (!executeSubmission) throw new Error('Expected a confirmed submission lease');
      expect(executeSubmission.phase).toBe('EXECUTE');
      await submissions.complete(executeSubmission.attemptId, executeSubmission.leaseToken, { externalReference: 'confirmation-123', confirmation: 'Application received', confirmationUrl: 'https://example.test/confirmation' });
      await expect(submissions.complete(executeSubmission.attemptId, executeSubmission.leaseToken, { externalReference: 'confirmation-123', confirmation: 'Application received', confirmationUrl: 'https://example.test/confirmation' })).resolves.toMatchObject({ submissionStatus: 'SUBMITTED' });
      await expect(prisma.application.findUniqueOrThrow({ where: { id: application.id } })).resolves.toMatchObject({ status: 'SUBMITTED' });
    } finally {
      await prisma.application.deleteMany({ where: { candidateId: candidate.id } });
      await prisma.candidate.delete({ where: { id: candidate.id } });
    }
  });
});
