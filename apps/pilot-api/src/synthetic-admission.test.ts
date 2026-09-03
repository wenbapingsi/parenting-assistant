import { describe, expect, it } from 'vitest';

import {
  LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE,
  LOCAL_PILOT_SYNTHETIC_TURN_CORPUS,
} from '@parenting-assistant/config';

import {
  createLocalPilotLocalReplyPolicy,
  LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY,
} from './local-reply-policy.js';
import {
  isExactLocalPilotSyntheticPrincipal,
  isExactLocalPilotSyntheticTurnBody,
  LOCAL_PILOT_SYNTHETIC_READINESS_RESPONSE,
} from './synthetic-admission.js';

describe('code-owned synthetic HTTPS admission fixture', () => {
  it('maps the reviewed corpus to the one exact local-only reply', async () => {
    const policy = createLocalPilotLocalReplyPolicy();

    await expect(
      policy.evaluate({ request: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text }),
    ).resolves.toBe(LOCAL_PILOT_FIXED_UNAVAILABLE_REPLY);
    expect(LOCAL_PILOT_SYNTHETIC_READINESS_RESPONSE).toEqual({
      profile: 'local-pilot-synthetic-https-v1',
      status: 'synthetic_only',
      acceptsFamilyData: false,
    });
  });

  it('admits only an exact one-property body and the fixed spouse pair', () => {
    expect(
      isExactLocalPilotSyntheticTurnBody({ text: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text }),
    ).toBe(true);
    for (const body of [
      { text: `${LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text} ` },
      { text: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text, extra: true },
      Object.create({ text: LOCAL_PILOT_SYNTHETIC_TURN_CORPUS.text }),
      null,
    ]) {
      expect(isExactLocalPilotSyntheticTurnBody(body)).toBe(false);
    }

    for (const memberId of [
      LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.principals.husbandMemberId,
      LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.principals.wifeMemberId,
    ]) {
      expect(
        isExactLocalPilotSyntheticPrincipal({
          householdId: LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.principals.householdId,
          memberId,
        }),
      ).toBe(true);
    }
    expect(
      isExactLocalPilotSyntheticPrincipal({
        householdId: LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE.principals.householdId,
        memberId: '00000000-0000-7000-8000-000000000099',
      }),
    ).toBe(false);
  });
});
