import process from 'node:process';

import {
  localDurableMigrationStatus,
  migrateLocalDurableDatabase,
  seedLocalDurableDatabase,
} from './operations.js';
import { runLocalDurableSmoke } from './smoke.js';

type Command = 'migrate-up' | 'migrate-status' | 'seed' | 'smoke';

try {
  const command = parseCommand(process.argv.slice(2));
  switch (command) {
    case 'migrate-up': {
      const result = await migrateLocalDurableDatabase();
      writeResult({
        status: 'ok',
        operation: command,
        applied: result.applied,
        appliedCount: result.status.appliedCount,
        pendingCount: result.status.pendingCount,
      });
      break;
    }
    case 'migrate-status': {
      const status = await localDurableMigrationStatus();
      writeResult({
        status: 'ok',
        operation: command,
        appliedCount: status.appliedCount,
        pendingCount: status.pendingCount,
        migrations: status.migrations.map((migration) => ({
          name: migration.name,
          checksum: migration.checksum,
          state: migration.state,
        })),
      });
      break;
    }
    case 'seed': {
      const result = await seedLocalDurableDatabase();
      writeResult({ status: 'ok', operation: command, ...result });
      break;
    }
    case 'smoke': {
      const result = await runLocalDurableSmoke();
      writeResult({ operation: command, ...result });
      break;
    }
  }
} catch {
  process.exitCode = 1;
  process.stderr.write('LOCAL_DURABLE_OPERATION_FAILED\n');
}

function parseCommand(args: readonly string[]): Command {
  if (args.length === 2 && args[0] === 'migrate' && args[1] === 'up') return 'migrate-up';
  if (args.length === 2 && args[0] === 'migrate' && args[1] === 'status') {
    return 'migrate-status';
  }
  if (args.length === 1 && args[0] === 'seed') return 'seed';
  if (args.length === 1 && args[0] === 'smoke') return 'smoke';
  throw new Error('LOCAL_DURABLE_COMMAND_INVALID');
}

function writeResult(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}
