import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';

import { describe, expect, it } from 'vitest';

const SCRIPT_URL = new URL('../public/real-text-alpha/app.js', import.meta.url);
const STYLE_URL = new URL('../public/real-text-alpha/styles.css', import.meta.url);

function sourceSection(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end < 0 || end <= start) {
    throw new Error(`Unable to extract browser production source: ${startMarker}`);
  }
  return source.slice(start, end);
}

describe('local real-text Alpha admin routing', () => {
  it('canonicalizes nested routes and legacy anchors without storing route state', async () => {
    const source = await readFile(SCRIPT_URL, 'utf8');
    const constants = sourceSection(
      source,
      "const ADMIN_DEFAULT_ROUTE = 'overview';",
      'const RESOURCE_PHOTO_REQUEST_TIMEOUT_MS',
    );
    const parsing = sourceSection(
      source,
      'function adminRouteTokens(',
      'function setAdminNavigationOpen(',
    );
    const router = new Script(`
      ${constants}
      ${parsing}
      ({ parse: parseAdminRoute, canonical: canonicalAdminRoutePath });
    `).runInNewContext({ location: { hash: '' } }) as {
      parse: (value?: string) => {
        path: string;
        module: string;
        tab?: string;
        recognized: boolean;
        legacyTargetId: string | null;
      };
      canonical: (value: string) => string | undefined;
    };

    expect(router.parse('#/child/asq')).toMatchObject({
      path: 'child/asq',
      module: 'child-profile',
      tab: 'asq',
      recognized: true,
    });
    expect(router.parse('#/child/journal')).toMatchObject({
      path: 'child/journal',
      module: 'child-profile',
      tab: 'journal',
      recognized: true,
    });
    expect(router.parse('#/resources/books')).toMatchObject({
      path: 'resources/books',
      module: 'resources',
      tab: 'books',
      recognized: true,
    });
    expect(router.parse('#/child/resources')).toMatchObject({
      path: 'overview',
      recognized: false,
    });
    expect(router.parse('#provider-section')).toMatchObject({
      path: 'settings',
      legacyTargetId: 'provider-section',
    });
    expect(router.parse('#child-profile-panel-journal')).toMatchObject({
      path: 'child/journal',
      tab: 'journal',
      legacyTargetId: 'child-profile-panel-journal',
    });
    expect(router.canonical('child')).toBe('child/basic');
    expect(router.canonical('resources')).toBe('resources/toys');
    expect(router.parse('#/not-a-route')).toMatchObject({
      path: 'overview',
      recognized: false,
    });
  });

  it('does not auto-load baby-profile routes across conflict or unsaved-input boundaries', async () => {
    const source = await readFile(SCRIPT_URL, 'utf8');
    const routeLoading = sourceSection(
      source,
      'function loadAdminRouteData(',
      'function applyAdminRoute(',
    );
    const result = new Script(`
      const calls = [];
      const clientState = {
        authenticated: true,
        childProfileLoadState: 'error',
        childProfileConflict: true,
        childProfileDirty: false,
        childGrowthJournalLoadState: 'idle',
      };
      function childProfileHasUnsavedBaseInput() {
        return clientState.childProfileDirty;
      }
      async function loadChildProfile() { calls.push('profile'); }
      async function loadChildGrowthJournals() { calls.push('journals'); }
      ${routeLoading}
      loadAdminRouteData({ module: 'child-profile', tab: 'basic' });
      const conflictCalls = [...calls];
      calls.length = 0;
      clientState.childProfileConflict = false;
      clientState.childProfileDirty = true;
      loadAdminRouteData({ module: 'child-profile', tab: 'basic' });
      const dirtyCalls = [...calls];
      calls.length = 0;
      clientState.childProfileDirty = false;
      loadAdminRouteData({ module: 'child-profile', tab: 'basic' });
      const cleanCalls = [...calls];
      calls.length = 0;
      clientState.childProfileLoadState = 'ready';
      loadAdminRouteData({ module: 'child-profile', tab: 'journal' });
      const journalCalls = [...calls];
      calls.length = 0;
      clientState.childGrowthJournalLoadState = 'ready';
      loadAdminRouteData({ module: 'child-profile', tab: 'journal' });
      ({ conflictCalls, dirtyCalls, cleanCalls, journalCalls, readyJournalCalls: [...calls] });
    `).runInNewContext() as {
      conflictCalls: string[];
      dirtyCalls: string[];
      cleanCalls: string[];
      journalCalls: string[];
      readyJournalCalls: string[];
    };

    expect([...result.conflictCalls]).toEqual([]);
    expect([...result.dirtyCalls]).toEqual([]);
    expect([...result.cleanCalls]).toEqual(['profile']);
    expect([...result.journalCalls]).toEqual(['journals']);
    expect([...result.readyJournalCalls]).toEqual([]);
  });

  it('restores the active module and nested tab when browser history changes the hash', async () => {
    const [source, styles] = await Promise.all([
      readFile(SCRIPT_URL, 'utf8'),
      readFile(STYLE_URL, 'utf8'),
    ]);
    expect(source).toContain('documentElement.dataset.adminActiveModule = resolved.module');
    expect(source).not.toContain('documentElement.dataset.adminModule = resolved.module');
    expect(source).toContain('\'.admin-navigation a[href^="#/"]\'');
    expect(styles).toContain("html[data-admin-active-module='resources']");
    expect(styles).not.toContain("html[data-admin-module='resources']");
    const constants = sourceSection(
      source,
      "const ADMIN_DEFAULT_ROUTE = 'overview';",
      'const RESOURCE_PHOTO_REQUEST_TIMEOUT_MS',
    );
    const routing = sourceSection(
      source,
      'function adminRouteTokens(',
      'function selectChildProfileTab(',
    );
    const harness = new Script(`
      ${constants}
      const routeCalls = [];
      const reviewClearCalls = [];
      let cancelledTurns = 0;
      const historyCalls = [];
      const scrollCalls = [];
      const listeners = {};
      const location = { hash: '#/resources/books', pathname: '/', search: '' };
      function testNode({ dataset = {}, classes = [], href = null } = {}) {
        const classNames = new Set(classes);
        const attributes = new Map(href === null ? [] : [['href', href]]);
        return {
          dataset,
          hidden: false,
          textContent: '',
          classList: {
            contains(name) { return classNames.has(name); },
            toggle(name, enabled) { if (enabled) classNames.add(name); else classNames.delete(name); },
          },
          setAttribute(name, value) { attributes.set(name, String(value)); },
          removeAttribute(name) { attributes.delete(name); },
          getAttribute(name) { return attributes.get(name) ?? null; },
          toggleAttribute(name, enabled) { if (enabled) attributes.set(name, ''); else attributes.delete(name); },
          contains() { return false; },
          focus() {},
          scrollIntoView() {},
          replaceChildren(...children) { this.children = children; },
          classes: classNames,
          attributes,
        };
      }
      const sharedProfileModule = testNode({ dataset: { adminModule: 'child-profile resources' } });
      const overviewModule = testNode({ dataset: { adminModule: 'overview' } });
      const childNavigation = testNode({
        dataset: { adminRoute: 'child/basic' },
        classes: ['admin-navigation__item'],
        href: '#/child/basic',
      });
      const resourceNavigation = testNode({
        dataset: { adminRoute: 'resources/toys' },
        classes: ['admin-navigation__item'],
        href: '#/resources/toys',
      });
      const childAsqNavigation = testNode({ href: '#/child/asq' });
      const resourceBooksNavigation = testNode({ href: '#/resources/books' });
      const quickAction = testNode({
        dataset: { adminRoute: 'assistant' },
        classes: ['admin-quick-action'],
        href: '#/assistant',
      });
      const navigation = [
        childNavigation,
        resourceNavigation,
        childAsqNavigation,
        resourceBooksNavigation,
      ];
      const pageTitle = testNode();
      const breadcrumb = testNode();
      const documentElement = testNode();
      const elements = {
        adminReviewInbox: testNode(),
        adminPendingRefresh: testNode(),
        adminPendingCount: testNode(),
        adminPendingStatus: testNode(),
        adminPendingList: testNode(),
      };
      const document = {
        title: '',
        activeElement: null,
        documentElement,
        body: { classList: { toggle() {} } },
        querySelectorAll(selector) {
          if (selector === '[data-admin-module]') {
            return [
              sharedProfileModule,
              overviewModule,
              ...(documentElement.dataset.adminModule === undefined ? [] : [documentElement]),
            ];
          }
          if (selector === '[data-admin-scope]') return [];
          if (selector === '.admin-navigation a[href^="#/"]') return navigation;
          if (selector.includes('[data-admin-route]')) return [...navigation, quickAction];
          return [];
        },
        getElementById(id) {
          if (id === 'admin-page-title') return pageTitle;
          if (id === 'admin-breadcrumb') return breadcrumb;
          return null;
        },
        addEventListener(type, listener) { listeners['document:' + type] = listener; },
      };
      const history = {
        state: null,
        scrollRestoration: 'auto',
        replaceState(state, _title, url) {
          this.state = state;
          location.hash = String(url).slice(String(url).indexOf('#'));
          historyCalls.push(['replace', location.hash]);
        },
        pushState(state, _title, url) {
          this.state = state;
          location.hash = String(url).slice(String(url).indexOf('#'));
          historyCalls.push(['push', location.hash]);
        },
      };
      const clientState = {
        adminRoutePath: null,
        authenticated: false,
        resourceLibraryActiveTab: 'toys',
        reviewInboxAbortController: undefined,
        reviewInboxIncompleteSources: Object.freeze([]),
        reviewInboxItems: Object.freeze([]),
        reviewInboxLoadingMore: false,
        reviewInboxLoadState: 'idle',
        reviewInboxNextCursor: null,
        reviewInboxReadAbortControllers: new Map(),
        reviewInboxRequestGeneration: 0,
      };
      function setText(element, value) { element.textContent = value; }
      function createElement(_tagName, _className, text = '') {
        const element = testNode();
        element.textContent = text;
        return element;
      }
      function cancelPendingConversationTurn() { cancelledTurns++; }
      function clearReportCorrectionReview(kind) { reviewClearCalls.push(kind); }
      function selectChildProfileTab(tab, focus, _load, synchronize) {
        routeCalls.push(['child', tab, focus, synchronize]);
      }
      function selectResourceLibraryTab(tab, focus, _load, synchronize) {
        clientState.resourceLibraryActiveTab = tab;
        routeCalls.push(['resource', tab, focus, synchronize]);
      }
      function addEventListener(type, listener) { listeners[type] = listener; }
      function requestAnimationFrame(callback) { callback(); }
      function scrollTo(options) { scrollCalls.push(options); }
      globalThis.location = location;
      globalThis.history = history;
      globalThis.document = document;
      globalThis.addEventListener = addEventListener;
      globalThis.requestAnimationFrame = requestAnimationFrame;
      globalThis.scrollTo = scrollTo;
      ${routing}
      initializeAdminRouter();
      ({
        location,
        history,
        listeners,
        navigation,
        quickAction,
        documentElement,
        sharedProfileModule,
        overviewModule,
        routeCalls,
        reviewClearCalls,
        historyCalls,
        scrollCalls,
        get cancelledTurns() { return cancelledTurns; },
        navigate: navigateAdminRoute,
      });
    `).runInNewContext() as {
      location: { hash: string };
      history: { scrollRestoration: string };
      listeners: Record<string, () => void>;
      navigation: Array<{
        classes: Set<string>;
        attributes: Map<string, string>;
      }>;
      quickAction: {
        classes: Set<string>;
        attributes: Map<string, string>;
      };
      documentElement: {
        dataset: Record<string, string>;
        hidden: boolean;
      };
      sharedProfileModule: { hidden: boolean };
      overviewModule: { hidden: boolean };
      routeCalls: Array<[string, string, boolean, boolean]>;
      reviewClearCalls: string[];
      historyCalls: Array<[string, string]>;
      scrollCalls: Array<{ top: number; left: number; behavior: string }>;
      cancelledTurns: number;
      navigate: (path: string) => boolean;
    };

    expect(harness.sharedProfileModule.hidden).toBe(false);
    expect(harness.overviewModule.hidden).toBe(true);
    expect(harness.history.scrollRestoration).toBe('manual');
    expect(harness.scrollCalls).toEqual([{ top: 0, left: 0, behavior: 'auto' }]);
    expect(harness.documentElement.hidden).toBe(false);
    expect(harness.documentElement.dataset).toMatchObject({
      adminActiveRoute: 'resources/books',
      adminActiveModule: 'resources',
    });
    expect(harness.documentElement.dataset['adminModule']).toBeUndefined();
    expect(harness.routeCalls.slice(-2)).toEqual([
      ['child', 'resources', false, false],
      ['resource', 'books', false, false],
    ]);
    expect(harness.navigation[1]?.classes.has('is-active')).toBe(true);
    expect(harness.navigation[3]?.attributes.get('aria-current')).toBe('page');
    expect(harness.quickAction.classes.has('is-active')).toBe(false);
    expect(harness.quickAction.attributes.has('aria-current')).toBe(false);

    harness.location.hash = '#/child/asq';
    harness.listeners['popstate']?.();
    expect(harness.scrollCalls).toHaveLength(2);
    expect(harness.documentElement.hidden).toBe(false);
    expect(harness.documentElement.dataset['adminActiveModule']).toBe('child-profile');
    expect(harness.routeCalls.at(-1)).toEqual(['child', 'asq', false, false]);
    expect(harness.navigation[0]?.classes.has('is-active')).toBe(true);
    expect(harness.navigation[1]?.classes.has('is-active')).toBe(false);
    expect(harness.navigation[2]?.attributes.get('aria-current')).toBe('page');
    expect(harness.navigation[3]?.attributes.has('aria-current')).toBe(false);

    expect(harness.navigate('child/journal')).toBe(true);
    expect(harness.location.hash).toBe('#/child/journal');
    expect(harness.historyCalls.at(-1)).toEqual(['push', '#/child/journal']);
    expect(harness.routeCalls.at(-1)).toEqual(['child', 'journal', false, false]);
    expect(harness.reviewClearCalls).toEqual(['asq']);

    expect(harness.navigate('child/health')).toBe(true);
    expect(harness.location.hash).toBe('#/child/health');
    expect(harness.historyCalls.at(-1)).toEqual(['push', '#/child/health']);
    expect(harness.documentElement.hidden).toBe(false);
    expect(harness.scrollCalls).toHaveLength(4);
    expect(harness.navigate('child/health')).toBe(true);
    expect(harness.scrollCalls).toHaveLength(4);

    expect(harness.navigate('overview')).toBe(true);
    expect(harness.reviewClearCalls).toEqual(['asq', 'health']);
    expect(harness.documentElement.hidden).toBe(false);
    expect(harness.documentElement.dataset['adminActiveModule']).toBe('overview');
    expect(harness.navigate('resources/toys')).toBe(true);
    expect(harness.documentElement.hidden).toBe(false);
    expect(harness.documentElement.dataset['adminActiveRoute']).toBe('resources/toys');
    expect(harness.documentElement.dataset['adminModule']).toBeUndefined();
    expect(harness.routeCalls.slice(-2)).toEqual([
      ['child', 'resources', false, false],
      ['resource', 'toys', false, false],
    ]);
    expect(harness.scrollCalls).toHaveLength(6);

    expect(harness.navigate('assistant')).toBe(true);
    expect(harness.scrollCalls).toHaveLength(7);
    expect(harness.quickAction.classes.has('is-active')).toBe(false);
    expect(harness.quickAction.attributes.has('aria-current')).toBe(false);

    expect(harness.cancelledTurns).toBe(0);
    harness.location.hash = '#provider-section';
    harness.listeners['hashchange']?.();
    expect(harness.location.hash).toBe('#/settings');
    expect(harness.cancelledTurns).toBe(1);
    expect(harness.scrollCalls).toHaveLength(7);
  });
});
