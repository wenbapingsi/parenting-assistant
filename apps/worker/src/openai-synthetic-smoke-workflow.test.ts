import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const workflow = readFileSync(
  new URL('../../../.github/workflows/openai-synthetic-smoke.yml', import.meta.url),
  'utf8',
);

describe('OpenAI synthetic smoke workflow trust boundary', () => {
  it('is manual-only, protected-main-only, and pins every external action by commit', () => {
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).not.toMatch(/^\s+(?:push|pull_request|pull_request_target|schedule):/mu);
    expect(workflow).toContain("github.repository == 'wenbapingsi/parenting-assistant'");
    expect(workflow).toContain("github.ref == 'refs/heads/main'");
    expect(workflow).toContain('github.ref_protected');
    expect(workflow).toContain('github.run_attempt == 1');
    expect(workflow).toContain('environment: openai-synthetic-smoke');

    const actions = [...workflow.matchAll(/uses:\s+([^\s#]+)/gu)].map((match) => match[1]);
    expect(actions).toHaveLength(2);
    for (const action of actions) {
      expect(action).toMatch(/^[a-z0-9_-]+\/[a-z0-9_-]+@[0-9a-f]{40}$/u);
    }
    expect(workflow).toContain('persist-credentials: false');
  });

  it('exposes the key only to the final direct-node call after the full gate', () => {
    const liveStep = workflow.indexOf('- name: Execute exactly one fixed-fixture provider request');
    expect(liveStep).toBeGreaterThan(workflow.indexOf('run: npm run check'));
    expect(workflow.slice(0, liveStep)).not.toContain('OPENAI_API_KEY');
    expect(workflow.match(/OPENAI_API_KEY/gu)).toHaveLength(1);
    expect(workflow.slice(liveStep)).toContain(
      'run: node apps/worker/dist/openai-synthetic-smoke-index.js',
    );
    expect(workflow).not.toContain('upload-artifact');
    expect(workflow).not.toContain('continue-on-error');
  });
});
