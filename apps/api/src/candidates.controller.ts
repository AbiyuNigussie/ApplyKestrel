import { Body, Controller, Get, Inject, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { candidateCreateSchema, candidateUpdateSchema } from '@applykestrel/matching';
import { apiSuccess } from '@applykestrel/shared';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { CandidatesService } from './candidates.service.js';

@Controller('candidates')
@UseGuards(ApiKeyGuard)
export class CandidatesController {
  public constructor(@Inject(CandidatesService) private readonly candidates: CandidatesService) {}
  @Post() async create(@Body() body: unknown): Promise<object> { return apiSuccess(await this.candidates.create(candidateCreateSchema.parse(body))); }
  @Get() async list(): Promise<object> { return apiSuccess(await this.candidates.list()); }
  @Get(':id') async get(@Param('id') id: string): Promise<object> { return apiSuccess(await this.candidates.get(z.uuid().parse(id))); }
  @Get(':id/personal-info') async personalInfo(@Param('id') id: string): Promise<object> { return apiSuccess(await this.candidates.personalInfo(z.uuid().parse(id))); }
  @Patch(':id') async update(@Param('id') id: string, @Body() body: unknown): Promise<object> { return apiSuccess(await this.candidates.update(z.uuid().parse(id), candidateUpdateSchema.parse(body))); }
}
