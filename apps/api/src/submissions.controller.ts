import { Body, Controller, Get, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { submissionCompletionSchema, submissionPreviewSchema } from '@applykestrel/applications';
import { apiSuccess } from '@applykestrel/shared';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { SubmissionsService } from './submissions.service.js';

const lease = z.object({ leaseToken: z.string().min(20) }).strict();
const fail = lease.extend({ error: z.string().trim().min(1).max(2000), uncertainOutcome: z.boolean().default(false) }).strict();
const questions = lease.extend({ questions: z.array(z.string().trim().min(1).max(2000)).min(1).max(50) }).strict();
const answers = z.object({ answers: z.record(z.string().trim().min(1).max(500), z.string().max(10_000)) }).strict();

@Controller()
@UseGuards(ApiKeyGuard)
export class SubmissionsController {
  public constructor(@Inject(SubmissionsService) private readonly submissions: SubmissionsService) {}
  @Post('applications/:id/submissions') @HttpCode(202) async request(@Param('id') id: string): Promise<object> { return apiSuccess(await this.submissions.request(z.uuid().parse(id))); }
  @Get('applications/:id/submissions') async list(@Param('id') id: string): Promise<object> { return apiSuccess(await this.submissions.list(z.uuid().parse(id))); }
  @Post('agent/submissions/claim') @HttpCode(200) async claim(): Promise<object> { return apiSuccess(await this.submissions.claim()); }
  @Post('agent/submissions/:id/context') @HttpCode(200) async context(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = lease.parse(body); return apiSuccess(await this.submissions.context(z.uuid().parse(id), input.leaseToken)); }
  @Post('agent/submissions/:id/preview') @HttpCode(200) async preview(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = z.object({ leaseToken: z.string().min(20), preview: submissionPreviewSchema }).strict().parse(body); return apiSuccess(await this.submissions.savePreview(z.uuid().parse(id), input.leaseToken, input.preview)); }
  @Post('agent/submissions/:id/needs-input') @HttpCode(200) async needsInput(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = questions.parse(body); return apiSuccess(await this.submissions.needsInput(z.uuid().parse(id), input.leaseToken, input.questions)); }
  @Post('agent/submissions/:id/complete') @HttpCode(200) async complete(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = z.object({ leaseToken: z.string().min(20), completion: submissionCompletionSchema }).strict().parse(body); return apiSuccess(await this.submissions.complete(z.uuid().parse(id), input.leaseToken, input.completion)); }
  @Post('agent/submissions/:id/fail') @HttpCode(200) async fail(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = fail.parse(body); return apiSuccess(await this.submissions.fail(z.uuid().parse(id), input.leaseToken, input.error, input.uncertainOutcome)); }
  @Post('submissions/:id/confirm') @HttpCode(200) async confirm(@Param('id') id: string): Promise<object> { return apiSuccess(await this.submissions.confirm(z.uuid().parse(id))); }
  @Post('submissions/:id/cancel') @HttpCode(200) async cancel(@Param('id') id: string): Promise<object> { return apiSuccess(await this.submissions.cancel(z.uuid().parse(id))); }
  @Post('submissions/:id/answer') @HttpCode(200) async answer(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = answers.parse(body); return apiSuccess(await this.submissions.answer(z.uuid().parse(id), input.answers)); }
}
