import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '@applykestrel/database';
import { jobDedupeKey } from '@applykestrel/core';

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
});
