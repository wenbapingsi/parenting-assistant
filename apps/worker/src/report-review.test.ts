import { once } from 'node:events';
import { chmod, mkdtemp, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { reportReminderHandler } from './report-review.js';

it('checks reminder capability before accepting work and forwards only attempt coordinates', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'pa-push-')));
  const path = join(dir, 's');
  const target = new URL('postgres://worker@127.0.0.1:5432/family');
  const schema = 'family_test';
  let enabled = false;
  const dispatched: string[] = [];
  const server = createServer((req, res) => {
    if (req.url === '/binding') {
      res.end(
        JSON.stringify({
          databaseHost: target.hostname,
          databasePort: 5432,
          databaseName: 'family',
          schemaName: schema,
          ...(enabled && { reportReviewPush: true }),
        }),
      );
    } else if (req.url === '/dispatch-reminder') {
      void text(req).then(
        (body) => {
          dispatched.push(body);
          res.writeHead(204).end();
        },
        () => res.destroy(),
      );
    } else res.writeHead(404).end();
  });
  try {
    server.listen(path);
    await once(server, 'listening');
    await chmod(path, 0o600);
    await expect(reportReminderHandler(path, target, schema)).rejects.toThrow(
      'REPORT_REVIEW_BINDING_MISMATCH',
    );
    expect(dispatched).toHaveLength(0);
    enabled = true;
    const handler = await reportReminderHandler(path, target, schema);
    const job = {
      id: randomUUID(),
      kind: 'report_review_push',
      sourceId: randomUUID(),
      sourceVersion: 2,
      targetId: randomUUID(),
      householdId: randomUUID(),
      memberId: randomUUID(),
      status: 'running' as const,
      attempt: 1,
      leaseToken: randomUUID(),
      operationId: null,
      resultRef: null,
    };
    const signal = new AbortController().signal;
    const operationId = randomUUID();
    await expect(handler.execute({ job, signal, operationId: null })).rejects.toThrow(
      'PUSH_INTENT_REQUIRED',
    );
    await handler.execute({ job, signal, operationId });
    expect(dispatched.map((body): unknown => JSON.parse(body))).toEqual([
      {
        jobId: job.id,
        attempt: job.attempt,
        leaseToken: job.leaseToken,
        sourceVersion: job.sourceVersion,
        targetId: job.targetId,
        operationId,
      },
    ]);
  } finally {
    await new Promise<void>((accept) => server.close(() => accept()));
    await rm(dir, { recursive: true, force: true });
  }
});
