import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const requestId = request.header('x-request-id') ?? randomUUID();
    const status = exception instanceof ZodError ? HttpStatus.BAD_REQUEST : exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const payload = exception instanceof HttpException ? exception.getResponse() : undefined;
    const details = exception instanceof ZodError ? exception.issues : typeof payload === 'object' ? payload : undefined;
    const message = exception instanceof ZodError ? 'Request validation failed' : exception instanceof Error && status !== 500 ? exception.message : 'Internal server error';
    response.status(status).json({
      error: {
        code: status === 500 ? 'INTERNAL_ERROR' : `HTTP_${String(status)}`,
        message,
        ...(details ? { details } : {}),
        requestId,
      },
    });
  }
}
