import {
  evaluateLocalRealTextPilotPreflight,
  loadConfig,
  type LocalRealTextPilotPreflightReport,
  type RuntimeConfig,
} from '@parenting-assistant/config';

/**
 * Read-only inventory for the unopened local real-text pilot gates.
 *
 * The configuration package owns the fixed fail-closed result. This wrapper
 * deliberately has no database, filesystem, network, listener, or channel
 * dependency and cannot accept or persist family data.
 */
export function runLocalRealTextPilotPreflight(
  config: RuntimeConfig = loadConfig(),
): LocalRealTextPilotPreflightReport {
  return evaluateLocalRealTextPilotPreflight(config);
}
