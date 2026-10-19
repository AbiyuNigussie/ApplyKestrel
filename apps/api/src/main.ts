import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { ApiExceptionFilter } from './http-exception.filter.js';
import { readApiConfig } from './config.js';

const app = await NestFactory.create(AppModule, { bufferLogs: true });
const config = readApiConfig();
app.useLogger(app.get(Logger));
app.setGlobalPrefix('api');
app.useGlobalFilters(new ApiExceptionFilter());
app.enableShutdownHooks();
await app.listen(config.PORT, '0.0.0.0');
