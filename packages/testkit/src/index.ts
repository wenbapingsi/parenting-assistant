export const SYNTHETIC_IDS = {
  household: '018f2b6c-7a00-7000-8000-000000000001',
  husband: '018f2b6c-7a00-7000-8000-000000000002',
  wife: '018f2b6c-7a00-7000-8000-000000000003',
  caregiver: '018f2b6c-7a00-7000-8000-000000000004',
  child: '018f2b6c-7a00-7000-8000-000000000005',
  correlation: '018f2b6c-7a00-7000-8000-000000000006',
} as const;

export const SYNTHETIC_CHANNEL_IDENTITIES = {
  husband: 'synthetic-wechat-husband',
  wife: 'synthetic-wechat-wife',
  caregiver: 'synthetic-wechat-caregiver',
  unbound: 'synthetic-wechat-unbound',
} as const;

export * from './synthetic-corpus.js';
