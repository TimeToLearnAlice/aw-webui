import { setSupportsMergeSubwatcherFields } from '~/util/serverCapabilities';
import {
  buildWorkReportQuery,
  getSupportedWorkReportHosts,
  getUnsupportedWorkReportHosts,
  getWorkReportHostBuckets,
  getWorkReportHostOptions,
  summarizeWorkSessions,
} from '~/util/workReport';

const buckets = [
  {
    id: 'aw-watcher-window_laptop',
    hostname: 'laptop',
    device_id: 'laptop',
    type: 'currentwindow',
    data: {},
  },
  {
    id: 'aw-watcher-afk_laptop',
    hostname: 'laptop',
    device_id: 'laptop',
    type: 'afkstatus',
    data: {},
  },
  {
    id: 'aw-watcher-window_phone',
    hostname: 'phone',
    device_id: 'phone',
    type: 'currentwindow',
    data: {},
  },
];

// Every category, no rules
const everything = { categories: [], filter_categories: [], include_audible: true };

describe('workReport host helpers', () => {
  test('getWorkReportHostOptions disables hosts without AFK buckets', () => {
    expect(getWorkReportHostOptions(buckets as any)).toEqual([
      { value: 'laptop', text: 'laptop', disabled: false },
      { value: 'phone', text: 'phone (requires aw-watcher-afk)', disabled: true },
    ]);
  });

  test('getUnsupportedWorkReportHosts returns selected hosts missing AFK buckets', () => {
    expect(getUnsupportedWorkReportHosts(['laptop', 'phone'], buckets as any)).toEqual(['phone']);
  });

  test('getSupportedWorkReportHosts returns only hosts with AFK buckets', () => {
    expect(getSupportedWorkReportHosts(['laptop', 'phone'], buckets as any)).toEqual(['laptop']);
  });

  test('buildWorkReportQuery uses single-arg flood() for both window and afk buckets', () => {
    // Regression: aw-query's flood() takes one argument. A previous version
    // passed breakTimeSeconds as a second argument, which made aw-server
    // respond with HTTP 400 "Tried to call function flood with invalid amount
    // of arguments" and broke the whole report.
    const query = buildWorkReportQuery(
      [{ host: 'laptop', window: 'aw-watcher-window_laptop', afk: 'aw-watcher-afk_laptop' }],
      everything
    );
    expect(query).toContain('events = flood(query_bucket("aw-watcher-window_laptop"));');
    expect(query).toContain('not_afk = flood(query_bucket("aw-watcher-afk_laptop"));');
    // Must NOT contain flood() with two arguments
    expect(query).not.toMatch(/flood\([^)]+,[^)]+\)/);
  });

  test('buildWorkReportQuery produces a snapshot-stable query for multiple hosts', () => {
    const query = buildWorkReportQuery(
      [
        { host: 'laptop', window: 'aw-watcher-window_laptop', afk: 'aw-watcher-afk_laptop' },
        { host: 'desktop', window: 'aw-watcher-window_desktop', afk: 'aw-watcher-afk_desktop' },
      ],
      { categories: [], filter_categories: [['Work']] }
    );
    // Without trailing spaces, which the pre-commit hook would strip from the snapshot
    expect(query.replace(/ +$/gm, '')).toMatchSnapshot();
  });

  test('getSupportedWorkReportHosts preserves selected host order', () => {
    const moreBuckets = [
      ...buckets,
      {
        id: 'aw-watcher-window_desktop',
        hostname: 'desktop',
        device_id: 'desktop',
        type: 'currentwindow',
        data: {},
      },
      {
        id: 'aw-watcher-afk_desktop',
        hostname: 'desktop',
        device_id: 'desktop',
        type: 'afkstatus',
        data: {},
      },
    ];

    expect(getSupportedWorkReportHosts(['desktop', 'phone', 'laptop'], moreBuckets as any)).toEqual(
      ['desktop', 'laptop']
    );
  });

  test('synced and Android buckets are named by hostname and queried by real id', () => {
    // Regression for ActivityWatch/aw-webui#1058: host names used to be
    // derived from bucket ids, so synced devices showed up as
    // "home-desktop-synced-from-home-desktop" and the query asked for
    // "aw-watcher-window_home-desktop-synced-from-home-desktop", which
    // doesn't exist.
    const syncedBuckets = [
      ...buckets.slice(0, 2),
      {
        id: 'aw-watcher-window_home-desktop-synced-from-home-desktop',
        hostname: 'home-desktop',
        device_id: 'home-desktop',
        type: 'currentwindow',
        data: {},
      },
      {
        id: 'aw-watcher-afk_home-desktop-synced-from-home-desktop',
        hostname: 'home-desktop',
        device_id: 'home-desktop',
        type: 'afkstatus',
        data: {},
      },
      {
        id: 'aw-watcher-android-synced-from-pixel-8',
        hostname: 'pixel-8',
        device_id: 'pixel-8',
        type: 'currentwindow',
        data: {},
      },
    ];

    expect(getWorkReportHostOptions(syncedBuckets as any)).toEqual([
      { value: 'laptop', text: 'laptop', disabled: false },
      { value: 'home-desktop', text: 'home-desktop', disabled: false },
      { value: 'pixel-8', text: 'pixel-8 (requires aw-watcher-afk)', disabled: true },
    ]);

    const hostBuckets = getWorkReportHostBuckets(
      ['home-desktop', 'pixel-8', 'laptop'],
      syncedBuckets as any
    );
    expect(hostBuckets).toEqual([
      {
        host: 'home-desktop',
        window: 'aw-watcher-window_home-desktop-synced-from-home-desktop',
        afk: 'aw-watcher-afk_home-desktop-synced-from-home-desktop',
        browsers: [],
      },
      {
        host: 'laptop',
        window: 'aw-watcher-window_laptop',
        afk: 'aw-watcher-afk_laptop',
        browsers: [],
      },
    ]);

    const query = buildWorkReportQuery(hostBuckets, everything);
    expect(query).toContain(
      'events = flood(query_bucket("aw-watcher-window_home-desktop-synced-from-home-desktop"));'
    );
    expect(query).toContain(
      'not_afk = flood(query_bucket("aw-watcher-afk_home-desktop-synced-from-home-desktop"));'
    );
  });
});

describe('addresses of web pages in the work report', () => {
  const browser = (id: string, hostname: string) => ({ id, hostname, type: 'web.tab.current' });
  const hosts = (...browsers: any[]) =>
    getWorkReportHostBuckets(['laptop'], [...buckets, ...browsers] as any);
  afterEach(() => setSupportsMergeSubwatcherFields(false));

  test('are merged before the rules are applied', () => {
    setSupportsMergeSubwatcherFields(true);
    const query = buildWorkReportQuery(
      hosts(browser('aw-watcher-web-firefox_laptop', 'laptop'), browser('other', 'desktop')),
      everything
    );
    expect(query).toContain('query_bucket("aw-watcher-web-firefox_laptop")');
    expect(query).not.toContain('query_bucket("other")');
    const merge = query.indexOf('merge_subwatcher_fields(');
    expect(merge).toBeGreaterThan(query.indexOf('filter_period_intersect(events, not_afk)'));
    expect(merge).toBeLessThan(query.indexOf('categorize('));
  });

  test('come from the bucket without a hostname when the host has none of its own', () => {
    expect(hosts(browser('aw-watcher-web-chrome', 'unknown'))[0].browsers).toEqual([
      'aw-watcher-web-chrome',
    ]);
  });

  test('do not come from a bucket without a hostname when several devices are selected', () => {
    const desktop = [
      { id: 'aw-watcher-window_desktop', hostname: 'desktop', type: 'currentwindow' },
      { id: 'aw-watcher-afk_desktop', hostname: 'desktop', type: 'afkstatus' },
    ];
    const all = [...buckets, ...desktop, browser('aw-watcher-web-chrome', 'unknown')] as any;
    const browsers = (...selected: string[]) =>
      getWorkReportHostBuckets(selected, all).map(h => h.browsers);
    expect(browsers('laptop', 'desktop')).toEqual([[], []]);
    expect(browsers('desktop')).toEqual([['aw-watcher-web-chrome']]);
  });

  test('are not merged on a server that cannot do it', () => {
    const withBrowser = hosts(browser('aw-watcher-web-firefox_laptop', 'laptop'));
    expect(buildWorkReportQuery(withBrowser, everything)).not.toContain('merge_subwatcher_fields(');
  });
});

describe('time without input in the work report', () => {
  const host = (name: string) => ({
    host: name,
    window: `aw-watcher-window_${name}`,
    afk: `aw-watcher-afk_${name}`,
    browsers: [`aw-watcher-web-firefox_${name}`],
  });

  test('counts sound in a browser tab on every device, unless switched off', () => {
    const both = [host('laptop'), host('desktop')];
    expect(buildWorkReportQuery(both, everything).match(/"audible", \[true\]/g)).toHaveLength(2);
    expect(buildWorkReportQuery(both, { ...everything, include_audible: false })).not.toContain(
      'audible'
    );
  });

  test('counts apps that are always active, on every device', () => {
    const query = buildWorkReportQuery([host('laptop'), host('desktop')], {
      ...everything,
      always_active_pattern: 'Zoom',
    });
    expect(query.match(/filter_keyvals_regex\(events, "app", "Zoom"\)/g)).toHaveLength(2);
  });
});

describe('summarizeWorkSessions', () => {
  const ev = (time: string, duration: number) => ({
    timestamp: `2026-10-02T${time}:00Z`,
    duration,
  });
  const fiveMinutes = 5 * 60;

  it('returns no sessions for no events', () => {
    expect(summarizeWorkSessions([], fiveMinutes)).toEqual({ bridgedSeconds: 0, sessions: 0 });
  });

  it('merges events separated by short gaps into one session', () => {
    // 09:00-09:10, 09:12-09:20, 09:23-09:30: gaps of 2 and 3 minutes
    const events = [ev('09:00', 600), ev('09:12', 480), ev('09:23', 420)];
    expect(summarizeWorkSessions(events, fiveMinutes)).toEqual({
      bridgedSeconds: 300,
      sessions: 1,
    });
  });

  it('starts a new session after a gap longer than the break time', () => {
    // 09:00-09:10, then a 20 minute break, then 09:30-09:40 and 09:41-09:45
    const events = [ev('09:41', 240), ev('09:00', 600), ev('09:30', 600)];
    expect(summarizeWorkSessions(events, fiveMinutes)).toEqual({
      bridgedSeconds: 60,
      sessions: 2,
    });
  });

  it('measures gaps from the latest end so far for nested events', () => {
    // 09:00-10:00 contains 09:10-09:11; 10:02 follows the outer event after 2 minutes
    const events = [ev('09:00', 3600), ev('09:10', 60), ev('10:02', 60)];
    expect(summarizeWorkSessions(events, fiveMinutes)).toEqual({
      bridgedSeconds: 120,
      sessions: 1,
    });
  });

  it('treats every gap as a break when the break time is zero', () => {
    const events = [ev('09:00', 60), ev('09:02', 60)];
    expect(summarizeWorkSessions(events, 0)).toEqual({ bridgedSeconds: 0, sessions: 2 });
  });
});
