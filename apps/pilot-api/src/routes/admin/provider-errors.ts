import { ProviderOperationError } from '@parenting-assistant/providers';
import { LocalAlphaKnowledgeTargetInUseError } from '../../local-provider-admin.js';
import { PilotApiError } from '../../http/errors.js';

export function mapProviderConfigurationError(error: unknown): PilotApiError {
  if (error instanceof LocalAlphaKnowledgeTargetInUseError) {
    return new PilotApiError(
      409,
      'knowledge_source_target_in_use',
      'Knowledge engine target is bound to managed knowledge sources',
    );
  }
  if (error instanceof ProviderOperationError && error.code === 'PROVIDER_CONFIGURATION_INVALID') {
    return new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return new PilotApiError(503, 'pilot_unavailable', 'Pilot is unavailable');
}

export function mapProviderTestError(error: unknown): PilotApiError {
  if (!(error instanceof ProviderOperationError)) {
    return new PilotApiError(502, 'provider_upstream_error', 'Provider connection test failed');
  }
  switch (error.code) {
    case 'PROVIDER_AUTHENTICATION_FAILED':
      return new PilotApiError(
        400,
        'provider_authentication_failed',
        'Provider authentication failed',
      );
    case 'PROVIDER_RATE_LIMITED':
      return new PilotApiError(429, 'provider_rate_limited', 'Provider rate limit exceeded');
    case 'PROVIDER_TIMEOUT':
      return new PilotApiError(504, 'provider_timeout', 'Provider connection test timed out');
    case 'PROVIDER_CONFIGURATION_INVALID':
    case 'PROVIDER_REGION_NOT_APPROVED':
      return new PilotApiError(
        400,
        'provider_configuration_invalid',
        'Provider configuration is invalid',
      );
    case 'PROVIDER_INVALID_OUTPUT':
      return new PilotApiError(
        502,
        'provider_response_invalid',
        'Provider returned an invalid response',
      );
    default:
      return new PilotApiError(502, 'provider_upstream_error', 'Provider connection test failed');
  }
}
