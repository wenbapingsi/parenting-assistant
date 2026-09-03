import { isAbsolute, normalize, sep } from 'node:path';

export const PROHIBITED_RUNTIME_ARTIFACT_PATTERN_SOURCE = String.raw`(?:^|[._-])(?:tests?|specs?|live|fixtures?|harness(?:es)?|testkits?|bench(?:es)?|benchmarks?)(?:[._-]|$)`;

const PROHIBITED_RUNTIME_ARTIFACT_PATTERN = new RegExp(
  PROHIBITED_RUNTIME_ARTIFACT_PATTERN_SOURCE,
  'u',
);

/** Code-owned filter for clearly non-runtime test and harness artifacts. */
export function isProhibitedRuntimeArtifactPath(relativePath) {
  if (
    typeof relativePath !== 'string' ||
    relativePath === '' ||
    isAbsolute(relativePath) ||
    normalize(relativePath) !== relativePath
  ) {
    return relativePath !== '';
  }
  const segments = relativePath.split(sep);
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..'))
    return true;
  const basename = segments.at(-1);
  if (
    basename === undefined ||
    basename.endsWith('.map') ||
    basename.endsWith('.d.ts') ||
    basename.endsWith('.d.mts') ||
    basename.endsWith('.d.cts') ||
    basename.endsWith('.tsbuildinfo')
  ) {
    return true;
  }
  return segments.some((segment) => PROHIBITED_RUNTIME_ARTIFACT_PATTERN.test(segment));
}
