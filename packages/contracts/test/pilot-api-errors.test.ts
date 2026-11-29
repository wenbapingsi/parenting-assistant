import { expect, it } from 'vitest';

import {
  isPilotApiErrorCode,
  PILOT_API_ERROR_CODES,
  PilotApiErrorCodeSchema,
} from '../src/index.js';

it('publishes a closed, immutable set of pilot API error codes for clients', () => {
  expect(Object.isFrozen(PILOT_API_ERROR_CODES)).toBe(true);
  expect(new Set(PILOT_API_ERROR_CODES).size).toBe(PILOT_API_ERROR_CODES.length);
  expect(PILOT_API_ERROR_CODES).toEqual(
    expect.arrayContaining([
      'unauthenticated',
      'turn_in_progress',
      'conversation_stream_unavailable',
      'report_lineage_conflict',
      'knowledge_source_remote_ambiguous',
      'FST_ERR_BAD_URL',
      'FST_ERR_MAX_PARAM_LENGTH',
    ]),
  );
  for (const code of PILOT_API_ERROR_CODES) {
    expect(isPilotApiErrorCode(code)).toBe(true);
    expect(PilotApiErrorCodeSchema.parse(code)).toBe(code);
  }
  for (const value of [undefined, null, '__proto__', 'constructor', 'unrecognized_diagnostic']) {
    expect(isPilotApiErrorCode(value)).toBe(false);
    expect(PilotApiErrorCodeSchema.safeParse(value).success).toBe(false);
  }
});
