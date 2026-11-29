import { request } from 'node:http';
import { requirePrivateReportSocket } from '@parenting-assistant/db/report-object-socket';
import { resolve, isAbsolute } from 'node:path';
import type { JobHandler } from './worker.js';

async function call(socketPath: string, path: string, signal: AbortSignal, body?: string) {
  return new Promise<string>((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path,
        method: body ? 'POST' : 'GET',
        signal,
        ...(body && {
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
          },
        }),
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8').on('data', (part: string) => {
          data += part;
          if (data.length > 1024) res.destroy(new Error('REPORT_REVIEW_RESPONSE_INVALID'));
        });
        res.on('error', reject);
        res.on('end', () =>
          res.statusCode === (body ? 204 : 200)
            ? resolve(data)
            : reject(new Error('REPORT_REVIEW_INCOMPLETE')),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

export async function reportReviewHandler(
  socketPath: string,
  target: URL,
  schema: string,
): Promise<JobHandler> {
  if (!isAbsolute(socketPath) || resolve(socketPath) !== socketPath)
    throw new Error('REPORT_REVIEW_SOCKET_INVALID');
  await requirePrivateReportSocket(socketPath);
  const binding: unknown = JSON.parse(
    await call(socketPath, '/binding', AbortSignal.timeout(5000)),
  );
  if (
    !binding ||
    typeof binding !== 'object' ||
    !('databaseHost' in binding) ||
    binding.databaseHost !== target.hostname ||
    !('databasePort' in binding) ||
    binding.databasePort !== Number(target.port || 5432) ||
    !('databaseName' in binding) ||
    '/' + String(binding.databaseName) !== target.pathname ||
    !('schemaName' in binding) ||
    binding.schemaName !== schema
  )
    throw new Error('REPORT_REVIEW_BINDING_MISMATCH');
  return {
    mode: 'transactional',
    async execute({ job, signal }) {
      const body = JSON.stringify({
        jobId: job.id,
        attempt: job.attempt,
        leaseToken: job.leaseToken,
        sourceVersion: job.sourceVersion,
      });
      await call(socketPath, '/process', signal, body);
      return job.sourceId;
    },
  };
}
