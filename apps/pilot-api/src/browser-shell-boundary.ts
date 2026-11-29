export const LOCAL_REAL_TEXT_ALPHA_WEB_PATHS = Object.freeze({
  document: '/',
  style: '/assets/styles.css',
  script: '/app.js',
  uploadScript: '/report-upload.js',
  reviewScript: '/report-review-form.js',
  conversationScript: '/conversation-transport.js',
});

export type LocalRealTextAlphaWebResource = keyof typeof LOCAL_REAL_TEXT_ALPHA_WEB_PATHS;

export type LocalRealTextAlphaWebFetchMetadata = Readonly<{
  origins: readonly string[];
  sites: readonly string[];
  modes: readonly string[];
  destinations: readonly string[];
}>;

/**
 * Classifies only the code-owned browser resources. Query strings,
 * alternate spellings and non-GET methods deliberately stay outside this
 * boundary.
 */
export function localRealTextAlphaWebResource(
  method: string,
  url: string,
): LocalRealTextAlphaWebResource | undefined {
  if (method !== 'GET') return undefined;
  for (const [resource, path] of Object.entries(LOCAL_REAL_TEXT_ALPHA_WEB_PATHS)) {
    if (url === path) return resource as LocalRealTextAlphaWebResource;
  }
  return undefined;
}

/**
 * Matches browser navigation and code-owned subresource requests separately.
 * The document is public code-owned HTML, so an IDE/chat link may navigate to
 * it cross-site. Subresources and every API route remain same-origin only.
 */
export function isExactLocalRealTextAlphaWebFetch(
  resource: LocalRealTextAlphaWebResource,
  metadata: LocalRealTextAlphaWebFetchMetadata,
  allowSameSiteNavigation = false,
): boolean {
  if (metadata.origins.length !== 0) return false;
  if (resource === 'document') {
    return (
      metadata.sites.length === 1 &&
      (metadata.sites[0] === 'none' ||
        metadata.sites[0] === 'same-origin' ||
        metadata.sites[0] === 'cross-site' ||
        (allowSameSiteNavigation && metadata.sites[0] === 'same-site')) &&
      hasExactValue(metadata.modes, 'navigate') &&
      hasExactValue(metadata.destinations, 'document')
    );
  }
  return (
    hasExactValue(metadata.sites, 'same-origin') &&
    hasExactValue(metadata.modes, 'no-cors') &&
    hasExactValue(metadata.destinations, resource === 'style' ? 'style' : 'script')
  );
}

function hasExactValue(values: readonly string[], expected: string): boolean {
  return values.length === 1 && values[0] === expected;
}
