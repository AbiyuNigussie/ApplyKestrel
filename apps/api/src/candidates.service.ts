import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, type Prisma } from '@applykestrel/database';
import type { CandidateCreateInput, CandidateUpdateInput } from '@applykestrel/matching';
import { CandidateCryptoService } from './candidate-crypto.service.js';

const includeProfile = { skills: true, experience: true, education: true } as const;
const matchingFields = new Set<keyof CandidateUpdateInput>([
  'professionalSummary', 'preferredRoles', 'preferredLocations', 'remotePreference', 'minimumSalary',
  'salaryCurrency', 'applicationPreferences', 'skills', 'experience', 'education',
]);
const date = (value: string | null | undefined): Date | null => value ? new Date(value) : null;
const skillCreate = (item: CandidateCreateInput['skills'][number]): Prisma.CandidateSkillCreateWithoutCandidateInput => ({ name: item.name, proficiency: item.proficiency ?? null, years: item.years ?? null });
const experienceCreate = (item: CandidateCreateInput['experience'][number]): Prisma.CandidateExperienceCreateWithoutCandidateInput => ({ company: item.company, title: item.title, description: item.description ?? null, skills: item.skills, startedAt: date(item.startedAt), endedAt: date(item.endedAt) });
const educationCreate = (item: CandidateCreateInput['education'][number]): Prisma.CandidateEducationCreateWithoutCandidateInput => ({ institution: item.institution, degree: item.degree ?? null, field: item.field ?? null, description: item.description ?? null, startedAt: date(item.startedAt), endedAt: date(item.endedAt) });
const withoutEncryptedInfo = <T extends { personalInfoEncrypted: Uint8Array | null }>(candidate: T): Omit<T, 'personalInfoEncrypted'> => {
  const safe = { ...candidate };
  Reflect.deleteProperty(safe, 'personalInfoEncrypted');
  return safe;
};

@Injectable()
export class CandidatesService {
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CandidateCryptoService) private readonly crypto: CandidateCryptoService,
  ) {}

  async create(input: CandidateCreateInput): Promise<object> {
    const candidate = await this.prisma.candidate.create({
      data: {
        displayName: input.displayName,
        personalInfoEncrypted: input.personalInfo ? this.crypto.encrypt(input.personalInfo) : null,
        professionalSummary: input.professionalSummary ?? null,
        preferredRoles: input.preferredRoles,
        preferredLocations: input.preferredLocations,
        remotePreference: input.remotePreference,
        minimumSalary: input.minimumSalary ?? null,
        salaryCurrency: input.salaryCurrency ?? null,
        cvReferences: input.cvReferences,
        applicationPreferences: input.applicationPreferences,
        active: input.active,
        notificationsEnabled: input.notificationsEnabled,
        telegramTarget: input.telegramTarget ?? null,
        skills: { create: input.skills.map(skillCreate) },
        experience: { create: input.experience.map(experienceCreate) },
        education: { create: input.education.map(educationCreate) },
      },
      include: includeProfile,
    });
    return withoutEncryptedInfo(candidate);
  }

  async list(): Promise<object[]> {
    const candidates = await this.prisma.candidate.findMany({ include: includeProfile, orderBy: { createdAt: 'desc' } });
    return candidates.map(withoutEncryptedInfo);
  }

  async get(id: string): Promise<object> {
    const candidate = await this.prisma.candidate.findUnique({ where: { id }, include: includeProfile });
    if (!candidate) throw new NotFoundException('Candidate not found');
    return withoutEncryptedInfo(candidate);
  }

  async personalInfo(id: string): Promise<unknown> {
    const candidate = await this.prisma.candidate.findUnique({ where: { id }, select: { personalInfoEncrypted: true } });
    if (!candidate) throw new NotFoundException('Candidate not found');
    return candidate.personalInfoEncrypted ? this.crypto.decrypt(candidate.personalInfoEncrypted) : null;
  }

  async update(id: string, input: CandidateUpdateInput): Promise<object> {
    await this.get(id);
    const changesMatching = Object.keys(input).some((key) => matchingFields.has(key as keyof CandidateUpdateInput));
    const scalar: Prisma.CandidateUpdateInput = {
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.personalInfo !== undefined ? { personalInfoEncrypted: input.personalInfo === null ? null : this.crypto.encrypt(input.personalInfo) } : {}),
      ...(input.professionalSummary !== undefined ? { professionalSummary: input.professionalSummary } : {}),
      ...(input.preferredRoles !== undefined ? { preferredRoles: input.preferredRoles } : {}),
      ...(input.preferredLocations !== undefined ? { preferredLocations: input.preferredLocations } : {}),
      ...(input.remotePreference !== undefined ? { remotePreference: input.remotePreference } : {}),
      ...(input.minimumSalary !== undefined ? { minimumSalary: input.minimumSalary } : {}),
      ...(input.salaryCurrency !== undefined ? { salaryCurrency: input.salaryCurrency } : {}),
      ...(input.cvReferences !== undefined ? { cvReferences: input.cvReferences } : {}),
      ...(input.applicationPreferences !== undefined ? { applicationPreferences: input.applicationPreferences } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.notificationsEnabled !== undefined ? { notificationsEnabled: input.notificationsEnabled } : {}),
      ...(input.telegramTarget !== undefined ? { telegramTarget: input.telegramTarget } : {}),
      ...(changesMatching ? { profileVersion: { increment: 1 } } : {}),
      ...(input.skills !== undefined ? { skills: { deleteMany: {}, create: input.skills.map(skillCreate) } } : {}),
      ...(input.experience !== undefined ? { experience: { deleteMany: {}, create: input.experience.map(experienceCreate) } } : {}),
      ...(input.education !== undefined ? { education: { deleteMany: {}, create: input.education.map(educationCreate) } } : {}),
    };
    const candidate = await this.prisma.candidate.update({ where: { id }, data: scalar, include: includeProfile });
    return withoutEncryptedInfo(candidate);
  }
}
