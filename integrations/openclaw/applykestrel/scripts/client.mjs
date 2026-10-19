#!/usr/bin/env node

const [command, first, second] = process.argv.slice(2);
const baseUrl = process.env.APPLYKESTREL_API_URL;
const apiKey = process.env.APPLYKESTREL_API_KEY;
if (!baseUrl) throw new Error('APPLYKESTREL_API_URL is required');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const boundedInteger = (value, fallback, maximum) => {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new Error('Expected a positive integer');
  const parsed = Number(value);
  if (parsed < 1 || parsed > maximum) throw new Error(`Value must be between 1 and ${maximum}`);
  return parsed;
};

let path;
let method = 'GET';
let body;
let protectedOperation = false;
switch (command) {
  case 'health': path = '/api/health'; break;
  case 'sources': path = '/api/sources'; break;
  case 'list': {
    const page = boundedInteger(first, 1, 100000);
    const pageSize = boundedInteger(second, 20, 100);
    path = `/api/jobs?page=${page}&pageSize=${pageSize}`;
    break;
  }
  case 'get':
    if (!first || !uuid.test(first)) throw new Error('get requires a job UUID');
    path = `/api/jobs/${first}`;
    break;
  case 'discover':
    path = '/api/jobs/discover'; method = 'POST'; protectedOperation = true;
    body = JSON.stringify({ source: 'ethiojobs', maxPages: boundedInteger(first, 10, 100) });
    break;
  case 'execution':
    if (!first || !uuid.test(first)) throw new Error('execution requires an execution UUID');
    path = `/api/executions/${first}`; protectedOperation = true;
    break;
  default: throw new Error('Command must be one of: health, sources, list, get, discover, execution');
}
if (protectedOperation && !apiKey) throw new Error('APPLYKESTREL_API_KEY is required for this operation');
const response = await fetch(new URL(path, baseUrl), {
  method,
  headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...(protectedOperation ? { authorization: `Bearer ${apiKey}` } : {}) },
  ...(body ? { body } : {}),
  signal: AbortSignal.timeout(30_000),
});
const text = await response.text();
if (!response.ok) throw new Error(`ApplyKestrel returned HTTP ${response.status}: ${text}`);
process.stdout.write(`${text}\n`);
