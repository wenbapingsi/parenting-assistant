import { describe, expect, it } from 'vitest';

import { assertLocalRealTextAlphaConfiguration, loadConfig } from '@parenting-assistant/config';

import { createLocalRealTextAlphaOcrProvider } from './local-ocr-provider.js';

describe('local real-text Alpha OCR composition', () => {
  it('constructs Vision only on an explicitly selected development Mac', () => {
    const config = loadConfig({
      NODE_ENV: 'development',
      PORT: '3444',
      PA_LOCAL_REAL_TEXT_ALPHA: 'true',
      PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true',
      PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/private/tmp/parenting-alpha-secrets',
      DATABASE_URL:
        'postgresql://parenting_alpha_runtime_v1:alpha@127.0.0.1:5432/parenting_alpha_v1',
      LOG_LEVEL: 'silent',
      GENERATION_PROVIDER: 'local_admin',
      GENERATION_PROVIDER_RETENTION: 'unreviewed',
      GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
      OCR_ENABLED: 'true',
      OCR_PROVIDER: 'local',
    });
    assertLocalRealTextAlphaConfiguration(config);

    const provider = createLocalRealTextAlphaOcrProvider(config, 'darwin');

    expect(
      createLocalRealTextAlphaOcrProvider({ ...config, OCR_PROVIDER: 'client' }, 'linux'),
    ).toBeUndefined();
    expect(() => createLocalRealTextAlphaOcrProvider(config, 'linux')).toThrow(/development Mac/u);
    expect(() =>
      createLocalRealTextAlphaOcrProvider(
        // @ts-expect-error Exercise the runtime check even if startup validation was bypassed.
        { ...config, NODE_ENV: 'production' },
        'darwin',
      ),
    ).toThrow(/development Mac/u);
    expect(provider?.provider).toBe('macos-vision-ocr');
    expect(provider?.capabilities).toMatchObject({
      execution: 'local',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'application/pdf'],
      maxPages: 20,
      pdfRasterDpi: 200,
      requiresCredentials: false,
      sourceLeavesDevice: false,
    });
  });

  it('builds only the explicitly selected approved cloud provider', () => {
    const config = loadConfig({
      NODE_ENV: 'development',
      PORT: '3444',
      PA_LOCAL_REAL_TEXT_ALPHA: 'true',
      PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN: 'true',
      PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: '/private/tmp/parenting-alpha-secrets',
      DATABASE_URL:
        'postgresql://parenting_alpha_runtime_v1:alpha@127.0.0.1:5432/parenting_alpha_v1',
      LOG_LEVEL: 'silent',
      GENERATION_PROVIDER: 'local_admin',
      GENERATION_PROVIDER_RETENTION: 'unreviewed',
      GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA: 'false',
      OCR_ENABLED: 'true',
      OCR_PROVIDER: 'aliyun',
      ALIBABA_CLOUD_ACCESS_KEY_ID: 'test-only-access-key-id',
      ALIBABA_CLOUD_ACCESS_KEY_SECRET: 'test-only-access-key-secret',
      ALIYUN_OCR_RETENTION: 'none',
      ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA: 'true',
    });
    assertLocalRealTextAlphaConfiguration(config);

    const provider = createLocalRealTextAlphaOcrProvider(config, 'linux');

    expect(provider?.provider).toBe('aliyun-ocr');
    expect(provider?.capabilities).toMatchObject({
      execution: 'cloud',
      supportedMimeTypes: ['image/jpeg', 'image/png', 'image/bmp'],
      maxPages: 1,
      requiresCredentials: true,
      sourceLeavesDevice: true,
    });
  });
});
