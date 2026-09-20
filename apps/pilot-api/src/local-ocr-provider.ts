import type { LocalRealTextAlphaRuntimeConfig } from '@parenting-assistant/config';
import {
  AliyunOcrProvider,
  AliyunOcrSdkClient,
  MacOsVisionOcrProvider,
  selectOcrProvider,
  type OcrProvider,
} from '@parenting-assistant/providers';

/**
 * Builds the single OCR provider selected by the reviewed Alpha startup profile.
 * Selection is intentionally startup-bound: a request can never fall back across
 * the local/cloud data boundary.
 */
export function createLocalRealTextAlphaOcrProvider(
  config: LocalRealTextAlphaRuntimeConfig,
): OcrProvider {
  const local = createLocalRealTextAlphaLocalOcrProvider();
  if (config.OCR_PROVIDER === 'local') {
    return selectOcrProvider('local', { local });
  }

  const accessKeyId = config.ALIBABA_CLOUD_ACCESS_KEY_ID;
  const accessKeySecret = config.ALIBABA_CLOUD_ACCESS_KEY_SECRET;
  if (accessKeyId === undefined || accessKeySecret === undefined) {
    throw new TypeError('Local real-text Alpha cloud OCR configuration is incomplete');
  }
  const client = new AliyunOcrSdkClient({
    accessKeyId,
    accessKeySecret,
    ...(config.ALIBABA_CLOUD_SECURITY_TOKEN === undefined
      ? {}
      : { securityToken: config.ALIBABA_CLOUD_SECURITY_TOKEN }),
    endpoint: config.ALIYUN_OCR_ENDPOINT,
  });
  const aliyun = new AliyunOcrProvider({
    client,
    retention: config.ALIYUN_OCR_RETENTION,
    approvedForSensitiveData: config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA,
  });
  return selectOcrProvider('aliyun', { local, aliyun });
}

/** Dedicated on-device fallback used when an independently selected cloud parser cannot run. */
export function createLocalRealTextAlphaLocalOcrProvider(): OcrProvider {
  return new MacOsVisionOcrProvider();
}
