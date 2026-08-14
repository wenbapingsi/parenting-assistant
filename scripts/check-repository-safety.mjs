import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import process from 'node:process';

const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
  encoding: 'utf8',
});

if (listed.status !== 0) {
  process.stderr.write('Unable to enumerate repository files safely.\n');
  process.exit(1);
}

const files = listed.stdout.split('\0').filter(Boolean);
const prohibitedSensitiveFile = /\.(?:pdf|docx?|xlsx?|jpe?g|png|heic|webp|wav|m4a|mp3|mp4)$/i;
const allowedSyntheticAsset = /(?:^|\/)(?:test|tests|testkit|fixtures)\/.*(?:synthetic|redacted)/i;
const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
];

const violations = [];
for (const file of files) {
  if (prohibitedSensitiveFile.test(file) && !allowedSyntheticAsset.test(file)) {
    violations.push(
      `${file}: sensitive binary files require an explicitly synthetic/redacted fixture name`,
    );
    continue;
  }

  if (
    /(?:^|\/)(?:Dockerfile(?:\.[^/]*)?)$/i.test(file) ||
    /\.(?:html|md|json|ya?ml|mjs|cjs|js|ts|tsx|py|sh|sql|toml|env|example)$/i.test(file)
  ) {
    let content;
    try {
      content = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const pattern of secretPatterns) {
      if (pattern.test(content)) {
        violations.push(`${file}: content resembles a committed secret or private key`);
      }
    }
  }
}

if (violations.length > 0) {
  process.stderr.write(`Repository safety check failed:\n${violations.join('\n')}\n`);
  process.exitCode = 1;
}
