import type { LocalRealTextAlphaRuntimeConfig } from '@parenting-assistant/config';
import {
  AliyunOcrProvider,
  AliyunOcrSdkClient,
  MacOsVisionOcrProvider,
  type OcrProvider,
} from '@parenting-assistant/providers';

/**
 * Builds the single OCR provider selected by the reviewed Alpha startup profile.
 * Selection is intentionally startup-bound: a request can never fall back across
 * the local/cloud data boundary.
 */
export function createLocalRealTextAlphaOcrProvider(
  config: LocalRealTextAlphaRuntimeConfig,
  platform = process.platform,
): OcrProvider | undefined {
  if (config.OCR_PROVIDER === 'client') return undefined;
  if (config.OCR_PROVIDER === 'local') {
    if (config.NODE_ENV !== 'development' || platform !== 'darwin') {
      throw new TypeError('macOS Vision requires an explicit local selection on a development Mac');
    }
    return new MacOsVisionOcrProvider();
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
  return new AliyunOcrProvider({
    client,
    retention: config.ALIYUN_OCR_RETENTION,
    approvedForSensitiveData: config.ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA,
  });
}
