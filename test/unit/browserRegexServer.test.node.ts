import { createPinia, setActivePinia } from 'pinia';
import { browserSearchQuery, canonicalEvents, fullDesktopQuery } from '~/queries';
import { useBucketsStore } from '~/stores/buckets';
import { useSettingsStore } from '~/stores/settings';
import {
  MERGE_SUBWATCHER_FIELDS_PROBE_QUERY,
  setSupportsMergeSubwatcherFields,
  supportsMergeSubwatcherFields,
} from '~/util/serverCapabilities';
import { categoryTimelineQuery } from '~/util/timelineCategories';
import { buildWorkReportQuery, getWorkReportHostBuckets } from '~/util/workReport';

// CI runs this against both supported servers; local unit runs need no server.
const server = process.env.AW_QUERY_TEST_SERVER_URL;
const describeWithServer = server ? describe : describe.skip;

describeWithServer('browser regex matching through the server', () => {
  // Tracks unexpected probe failures so enrichment tests fail loudly instead of
  // silently skipping (e.g. a transient HTTP 500 looks like "unsupported" without this).
  let probeError: Error | null = null;

  // aw-server v0.12.3b18 (the Python floor) can't parse a string that holds both
  // an escaped quote and a semicolon, e.g. a rule like `\"Draft; v2\"`: it
  // answers 400 even for the plain query below. That is a limit of the old
  // server, not of the rule serialization, so the rule is only exercised where
  // the server accepts it.
  let supportsSemicolonInEscapedQuote = false;

  // Older servers (the supported floor) lack merge_subwatcher_fields; enabling
  // the capability only when the server resolves it keeps this suite green
  // there while still exercising URL enrichment against newer servers.
  beforeAll(async () => {
    try {
      const response = await fetch(`${server}/api/0/query/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeperiods: ['2000-01-01T00:00:00Z/2000-01-01T00:00:01Z'],
          query: [MERGE_SUBWATCHER_FIELDS_PROBE_QUERY],
        }),
      });
      if (response.ok) {
        setSupportsMergeSubwatcherFields(true);
      } else {
        // An unsupported server rejects the unknown function: aw-server-rust with
        // VariableNotDefined, aw-server (Python) with QueryInterpretException
        // "Tried to call function '…' which doesn't exist". Any other non-OK
        // response (5xx, auth error, …) is unexpected — record it so enrichment
        // tests fail rather than silently skip.
        const body = await response.text();
        const unsupported =
          body.includes('VariableNotDefined') ||
          (body.includes('QueryInterpretException') &&
            body.includes("'merge_subwatcher_fields' which doesn't exist"));
        if (unsupported) {
          setSupportsMergeSubwatcherFields(false);
        } else {
          probeError = new Error(`Unexpected probe response ${response.status}: ${body}`);
          setSupportsMergeSubwatcherFields(false);
        }
      }
    } catch (e) {
      probeError = e instanceof Error ? e : new Error(String(e));
      setSupportsMergeSubwatcherFields(false);
    }
  });

  beforeAll(async () => {
    try {
      const response = await fetch(`${server}/api/0/query/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeperiods: ['2000-01-01T00:00:00Z/2000-01-01T00:00:01Z'],
          query: ['x = "a\\"; b";', 'RETURN = x;'],
        }),
      });
      supportsSemicolonInEscapedQuote = response.ok;
    } catch (e) {
      probeError = e instanceof Error ? e : new Error(String(e));
    }
  });

  afterAll(() => setSupportsMergeSubwatcherFields(false));

  test.each([
    ['https://native.example/page', 'https://native.example/page', 'native.example'],
    [undefined, 'https://browser.example/page', 'browser.example'],
    ['not a valid URL', 'not a valid URL', undefined],
  ])('derives the domain from the chosen window URL %s', async (nativeUrl, url, domain) => {
    // This regression needs the new backend function, unlike the compatibility
    // cases below that also run against the supported server floor.
    if (probeError) throw probeError;
    if (!supportsMergeSubwatcherFields()) return;
    const suffix = `url-domain-${process.pid}-${Date.now()}`;
    const windowBucket = `aw-watcher-window_${suffix}`;
    const browserBucket = `aw-watcher-web-chrome_${suffix}`;
    const created: string[] = [];
    const windowData: Record<string, string> = { app: 'Google Chrome', title: 'Native page' };
    if (nativeUrl !== undefined) windowData.url = nativeUrl;
    try {
      for (const [id, type, data] of [
        [windowBucket, 'currentwindow', windowData],
        [browserBucket, 'web.tab.current', { url: 'https://browser.example/page' }],
      ] as const) {
        await request(`/buckets/${id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type,
          hostname: suffix,
        });
        created.push(id);
        await request(`/buckets/${id}/events`, 'POST', [
          {
            timestamp: '2026-01-01T12:00:00Z',
            duration: 60,
            data,
          },
        ]);
      }
      const query = canonicalEvents({
        bid_window: windowBucket,
        bid_afk: '',
        bid_browsers: [browserBucket],
        filter_afk: false,
        include_audible: false,
        categories: [],
        filter_categories: [],
      });
      const result = await request('/query/', 'POST', {
        timeperiods: ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'],
        query: [query, 'RETURN = events;'],
      });
      expect(result[0]).toHaveLength(1);
      expect(result[0][0].duration).toBe(60);
      expect(result[0][0].data.url).toBe(url);
      if (domain === undefined) {
        // Python's parser emits an empty domain for malformed URLs; Rust
        // leaves it absent. Neither may retain the other page's domain.
        expect(result[0][0].data.$domain).toBeFalsy();
      } else {
        expect(result[0][0].data.$domain).toBe(domain);
      }
    } finally {
      for (const id of created) await request(`/buckets/${id}`, 'DELETE');
    }
  });

  async function request(path: string, method: string, body?: unknown): Promise<any> {
    const response = await fetch(`${server}/api/0${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${text}`);
    }
    return text ? JSON.parse(text) : undefined;
  }

  test.each([
    ['arc', 'Arc.exe', 60],
    ['arc', 'arc.exe', 60],
    ['arc', 'ArcXexe', 0],
    ['chrome', 'Arc.exe', 60],
    ['chrome', 'arc.exe', 60],
    ['chrome', 'Dia.exe', 60],
    ['chrome', 'ArcXexe', 0],
    ['chrome', 'DiaXexe', 0],
  ])('%s bucket with %s retains %i seconds', async (browser, app, expected) => {
    const suffix = `regex-${process.pid}-${Date.now()}-${browser}-${app}`;
    const windowBucket = `aw-watcher-window_${suffix}`;
    const afkBucket = `aw-watcher-afk_${suffix}`;
    const browserBucket = `aw-watcher-web-${browser}_${suffix}`;
    const created: string[] = [];
    const timestamp = '2026-01-01T12:00:00Z';
    try {
      for (const [id, type, data] of [
        [windowBucket, 'currentwindow', { app, title: 'Browser test' }],
        [afkBucket, 'afkstatus', { status: 'not-afk' }],
        [browserBucket, 'web.tab.current', { url: 'https://example.com/', title: 'Browser test' }],
      ] as const) {
        await request(`/buckets/${id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type,
          hostname: suffix,
        });
        created.push(id);
        await request(`/buckets/${id}/events`, 'POST', [{ timestamp, duration: 60, data }]);
      }
      const query = fullDesktopQuery({
        bid_window: windowBucket,
        bid_afk: afkBucket,
        bid_browsers: [browserBucket],
        filter_afk: true,
        include_audible: false,
        categories: [],
        filter_categories: [],
      });
      const result = await request('/query/', 'POST', {
        timeperiods: ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'],
        query,
      });
      expect(result[0].browser.duration).toBe(expected);
    } finally {
      for (const id of created) {
        await request(`/buckets/${id}`, 'DELETE');
      }
    }
  });

  test('a rule for an address gives the same time in every view', async () => {
    expect(probeError).toBeNull();
    if (!supportsMergeSubwatcherFields()) return;
    const host = `urls-${process.pid}-${Date.now()}`;
    const ids = {
      window: `aw-watcher-window_${host}`,
      afk: `aw-watcher-afk_${host}`,
      browser: `aw-watcher-web-firefox_${host}`,
    };
    const at = (second: number) => `2026-01-01T12:00:${second}Z`;
    const page = (second: number, url: string) => ({
      timestamp: at(second),
      duration: 10,
      data: { url, title: 'A page', audible: false, incognito: false },
    });
    const buckets = [
      {
        id: ids.window,
        type: 'currentwindow',
        events: [{ timestamp: at(10), duration: 30, data: { app: 'firefox', title: 'A page' } }],
      },
      {
        id: ids.afk,
        type: 'afkstatus',
        events: [{ timestamp: at(10), duration: 30, data: { status: 'not-afk' } }],
      },
      {
        id: ids.browser,
        type: 'web.tab.current',
        events: [page(10, 'https://shop.example/a'), page(20, 'https://tickets.example/1')],
      },
    ].map(b => ({ ...b, hostname: host }));
    const timeperiods = ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'];
    const categories: any = [[['Tickets'], { type: 'regex', regex: 'tickets\\.example' }]];
    const created: string[] = [];
    try {
      for (const { id, type, events } of buckets) {
        await request(`/buckets/${id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type,
          hostname: host,
        });
        created.push(id);
        await request(`/buckets/${id}/events`, 'POST', events);
      }
      const run = async (query: string[]) =>
        (await request('/query/', 'POST', { timeperiods, query }))[0];
      const tickets = (events: any[]) =>
        events
          .filter(e => e.data.$category[0] === 'Tickets')
          .reduce((sum, e) => sum + e.duration, 0);

      const params = {
        bid_window: ids.window,
        bid_afk: ids.afk,
        bid_browsers: [ids.browser],
        filter_afk: true,
        categories,
        filter_categories: [],
      };
      const activity = await run(fullDesktopQuery({ ...params, include_audible: false }));
      expect(tickets(activity.window.cat_events)).toBe(10);
      // Trends, Report, Alerts, Graph and the Category Builder
      const events = await run([...canonicalEvents(params).split('\n'), 'RETURN = events;']);
      expect(tickets(events)).toBe(10);
      expect(events.reduce((sum: number, e: any) => sum + e.duration, 0)).toBe(30);
      const timeline = await run(
        categoryTimelineQuery(buckets, buckets, { categories, filter_categories: [] })
      );
      expect(tickets(timeline)).toBe(10);
      const report = await run(
        buildWorkReportQuery(
          [{ host, window: ids.window, afk: ids.afk, browsers: [ids.browser] }],
          { categories, filter_categories: [['Tickets']] }
        ).split('\n')
      );
      expect(report.duration).toBe(10);
    } finally {
      for (const id of created) await request(`/buckets/${id}`, 'DELETE');
    }
  });

  test('a call in a tab and an always active app count the same in every view', async () => {
    const host = `sound-${process.pid}-${Date.now()}`;
    const ids = {
      window: `aw-watcher-window_${host}`,
      afk: `aw-watcher-afk_${host}`,
      browser: `aw-watcher-web-firefox_${host}`,
    };
    const at = (second: number) => `2026-01-01T12:00:${second}Z`;
    const page = (second: number, title: string, audible: boolean) => ({
      timestamp: at(second),
      duration: 10,
      data: { url: 'https://example.com/', title, audible, incognito: false },
    });
    const app = (second: number, name: string, title: string) => ({
      timestamp: at(second),
      duration: 10,
      data: { app: name, title },
    });
    // Typing for 10 s, then away: 10 s each of a call in a tab, a silent page and Zoom
    const buckets = [
      {
        id: ids.window,
        type: 'currentwindow',
        events: [
          app(10, 'Editor', 'Draft'),
          app(20, 'firefox', 'Call'),
          app(30, 'firefox', 'Silent'),
          app(40, 'Zoom', 'Meeting'),
        ],
      },
      {
        id: ids.afk,
        type: 'afkstatus',
        events: [
          { timestamp: at(10), duration: 10, data: { status: 'not-afk' } },
          { timestamp: at(20), duration: 30, data: { status: 'afk' } },
        ],
      },
      {
        id: ids.browser,
        type: 'web.tab.current',
        events: [page(20, 'Call', true), page(30, 'Silent', false)],
      },
    ].map(b => ({ ...b, hostname: host }));
    const timeperiods = ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'];
    const created: string[] = [];
    try {
      for (const { id, type, events } of buckets) {
        await request(`/buckets/${id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type,
          hostname: host,
        });
        created.push(id);
        await request(`/buckets/${id}/events`, 'POST', events);
      }
      const run = async (query: string[]) =>
        (await request('/query/', 'POST', { timeperiods, query }))[0];

      setActivePinia(createPinia());
      useBucketsStore().update_buckets(buckets as any);
      useSettingsStore().always_active_pattern = 'Zoom';
      const params = {
        ...useBucketsStore().desktopQueryParams(host),
        filter_afk: true,
        categories: [],
        filter_categories: [],
      };
      const activity = await run(fullDesktopQuery(params));
      expect(activity.window.duration).toBe(30);
      // Trends, Report, Alerts, Graph and the Category Builder
      const events = await run([...canonicalEvents(params).split('\n'), 'RETURN = events;']);
      expect(events.map((e: any) => e.data.title).sort()).toEqual(['Call', 'Draft', 'Meeting']);
      // Work Report and Billable Hours
      const report = await run(
        buildWorkReportQuery(getWorkReportHostBuckets([host], buckets as any), {
          categories: [],
          filter_categories: [],
          always_active_pattern: 'Zoom',
          include_audible: true,
        }).split('\n')
      );
      expect(report.duration).toBe(30);
    } finally {
      for (const id of created) await request(`/buckets/${id}`, 'DELETE');
    }
  });

  test('with several devices, time with input goes before sound and always active apps', async () => {
    const id = `${process.pid}-${Date.now()}`;
    const at = (second: number) => `2026-01-01T12:00:${second}Z`;
    const app = (second: number, name: string, title: string) => ({
      timestamp: at(second),
      duration: 10,
      data: { app: name, title },
    });
    const status = (second: number, duration: number, value: string) => ({
      timestamp: at(second),
      duration,
      data: { status: value },
    });
    const call = { url: 'https://example.com/', title: 'Call', audible: true, incognito: false };
    // On the laptop: typing, then 10 s each of a call in a tab and Zoom without input.
    // On the second device: typing during Zoom. The third one has no events.
    const events: Record<string, Record<string, any[]>> = {
      laptop: {
        currentwindow: [
          app(10, 'Editor', 'Draft'),
          app(20, 'firefox', 'Call'),
          app(30, 'Zoom', 'Meeting'),
        ],
        afkstatus: [status(10, 10, 'not-afk'), status(20, 20, 'afk')],
        'web.tab.current': [{ timestamp: at(20), duration: 10, data: call }],
      },
      second: {
        currentwindow: [app(30, 'Editor', 'Invoice')],
        afkstatus: [status(30, 10, 'not-afk')],
      },
      empty: { currentwindow: [], afkstatus: [] },
    };
    const watchers: Record<string, string> = {
      currentwindow: 'aw-watcher-window',
      afkstatus: 'aw-watcher-afk',
      'web.tab.current': 'aw-watcher-web-firefox',
    };
    const buckets = Object.entries(events).flatMap(([name, types]) =>
      Object.entries(types).map(([type, list]) => ({
        id: `${watchers[type]}_${name}-${id}`,
        type,
        hostname: `${name}-${id}`,
        events: list,
      }))
    );
    const created: string[] = [];
    try {
      for (const bucket of buckets) {
        await request(`/buckets/${bucket.id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type: bucket.type,
          hostname: bucket.hostname,
        });
        created.push(bucket.id);
        if (bucket.events.length > 0) {
          await request(`/buckets/${bucket.id}/events`, 'POST', bucket.events);
        }
      }
      const titles = async (names: string[], include_audible = true) => {
        const hosts = names.map(name => `${name}-${id}`);
        const query = buildWorkReportQuery(getWorkReportHostBuckets(hosts, buckets as any), {
          categories: [],
          filter_categories: [],
          always_active_pattern: 'Zoom',
          include_audible,
        }).split('\n');
        const timeperiods = ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'];
        const [report] = await request('/query/', 'POST', { timeperiods, query });
        const shown = report.events.filter((e: any) => e.duration > 0);
        expect(report.duration).toBe(10 * shown.length);
        return shown.map((e: any) => e.data.title).sort();
      };
      expect(await titles(['laptop', 'empty'])).toEqual(['Call', 'Draft', 'Meeting']);
      expect(await titles(['empty', 'laptop'])).toEqual(['Call', 'Draft', 'Meeting']);
      expect(await titles(['laptop', 'second'])).toEqual(['Call', 'Draft', 'Invoice']);
      expect(await titles(['second', 'laptop'])).toEqual(['Call', 'Draft', 'Invoice']);
      expect(await titles(['laptop', 'second'], false)).toEqual(['Draft', 'Invoice']);
    } finally {
      for (const bucket of created) await request(`/buckets/${bucket}`, 'DELETE');
    }
  });

  test('regexes ending in a backslash match and leave other rules alone', async () => {
    const suffix = `backslash-${process.pid}-${Date.now()}`;
    const windowBucket = `aw-watcher-window_${suffix}`;
    const afkBucket = `aw-watcher-afk_${suffix}`;
    const activeBucket = `aw-watcher-afk_active_${suffix}`;
    const browserBucket = `aw-watcher-web-firefox_${suffix}`;
    const created: string[] = [];
    const at = (second: number) => `2026-01-01T12:00:${second}Z`;
    const titles = ['C:\\Users', 'D:\\Games', '"Draft; v2"', 'Other'];
    const timeperiods = ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'];
    try {
      for (const [id, type, events] of [
        [
          windowBucket,
          'currentwindow',
          titles.map((title, i) => ({
            timestamp: at(10 + i * 10),
            duration: 10,
            data: { app: 'Explorer', title },
          })),
        ],
        // The user is away the whole time, so only the always-active pattern counts.
        [afkBucket, 'afkstatus', [{ timestamp: at(10), duration: 40, data: { status: 'afk' } }]],
        [
          activeBucket,
          'afkstatus',
          [{ timestamp: at(10), duration: 40, data: { status: 'not-afk' } }],
        ],
        [
          browserBucket,
          'web.tab.current',
          titles.map((title, i) => ({
            timestamp: at(10 + i * 10),
            duration: 10,
            data: { url: 'https://example.com/', title },
          })),
        ],
      ] as const) {
        await request(`/buckets/${id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type,
          hostname: suffix,
        });
        created.push(id);
        await request(`/buckets/${id}/events`, 'POST', events);
      }

      const params = {
        bid_window: windowBucket,
        bid_afk: afkBucket,
        bid_browsers: [],
        filter_afk: false,
        include_audible: false,
        categories: [
          [['C'], { type: 'regex', regex: 'C:\\\\' }],
          [['D'], { type: 'regex', regex: 'D:\\\\' }],
          ...(supportsSemicolonInEscapedQuote
            ? [[['Draft'], { type: 'regex', regex: '(\\"Draft; v2\\")' }]]
            : []),
        ] as [string[], { type: string; regex: string }][],
        filter_categories: [],
      };
      const [all] = await request('/query/', 'POST', {
        timeperiods,
        query: fullDesktopQuery(params),
      });
      const seconds = Object.fromEntries(
        all.window.cat_events.map((e: any) => [e.data.$category.join(' > '), e.duration])
      );
      expect(seconds).toEqual(
        supportsSemicolonInEscapedQuote
          ? { C: 10, D: 10, Draft: 10, Uncategorized: 10 }
          : { C: 10, D: 10, Uncategorized: 20 }
      );

      const [report] = await request('/query/', 'POST', {
        timeperiods,
        query: buildWorkReportQuery([{ host: suffix, window: windowBucket, afk: activeBucket }], {
          categories: params.categories,
          filter_categories: supportsSemicolonInEscapedQuote ? [['C'], ['Draft']] : [['C']],
        }).split('\n'),
      });
      expect(report.duration).toBe(supportsSemicolonInEscapedQuote ? 20 : 10);

      const [active] = await request('/query/', 'POST', {
        timeperiods,
        query: fullDesktopQuery({ ...params, filter_afk: true, always_active_pattern: 'C:\\\\' }),
      });
      expect(active.window.duration).toBe(10);

      const [found] = await request('/query/', 'POST', {
        timeperiods,
        query: browserSearchQuery([browserBucket], 'c:\\\\'),
      });
      expect(found.map((e: any) => e.data.title)).toEqual(['C:\\Users']);
    } finally {
      for (const id of created) {
        await request(`/buckets/${id}`, 'DELETE');
      }
    }
  });

  test.each([
    { filter_afk: true, include_audible: false, duration: 10, sites: ['active'] },
    { filter_afk: true, include_audible: true, duration: 20, sites: ['active', 'audible'] },
    {
      filter_afk: false,
      include_audible: false,
      duration: 30,
      sites: ['active', 'silent', 'audible'],
    },
    {
      filter_afk: false,
      include_audible: true,
      duration: 30,
      sites: ['active', 'silent', 'audible'],
    },
  ])(
    'browser totals respect filter_afk=$filter_afk and include_audible=$include_audible',
    async ({ filter_afk, include_audible, duration, sites }) => {
      const suffix = `afk-${process.pid}-${Date.now()}`;
      const windowBucket = `aw-watcher-window_${suffix}`;
      const afkBucket = `aw-watcher-afk_${suffix}`;
      const browserBucket = `aw-watcher-web-firefox_${suffix}`;
      const created: string[] = [];
      const event = (second: number, seconds: number, data: Record<string, unknown>) => ({
        timestamp: new Date(Date.UTC(2026, 0, 1, 12, 0, second)).toISOString(),
        duration: seconds,
        data,
      });
      try {
        for (const [id, type, events] of [
          [
            windowBucket,
            'currentwindow',
            [event(0, 30, { app: 'Firefox', title: 'Browser test' })],
          ],
          [
            afkBucket,
            'afkstatus',
            [event(0, 10, { status: 'not-afk' }), event(10, 20, { status: 'afk' })],
          ],
          [
            browserBucket,
            'web.tab.current',
            ['active', 'silent', 'audible'].map((site, index) =>
              event(index * 10, 10, {
                url: `https://${site}.example/`,
                title: site,
                audible: site === 'audible',
              })
            ),
          ],
        ] as const) {
          await request(`/buckets/${id}`, 'POST', {
            client: 'aw-webui-regression-test',
            type,
            hostname: suffix,
          });
          created.push(id);
          await request(`/buckets/${id}/events`, 'POST', events);
        }
        const query = fullDesktopQuery({
          bid_window: windowBucket,
          bid_afk: afkBucket,
          bid_browsers: [browserBucket],
          filter_afk,
          include_audible,
          categories: [],
          filter_categories: [],
        });
        const result = await request('/query/', 'POST', {
          timeperiods: ['2026-01-01T12:00:00Z/2026-01-01T12:00:30Z'],
          query,
        });
        expect(result[0].window.duration).toBe(duration);
        expect(result[0].browser.duration).toBe(duration);
        expect(result[0].browser.urls.map(event => event.data.url).sort()).toEqual(
          sites.map(site => `https://${site}.example/`).sort()
        );
      } finally {
        for (const id of created) {
          await request(`/buckets/${id}`, 'DELETE');
        }
      }
    }
  );

  test('two profile buckets of one browser both count, overlapping time once', async () => {
    const suffix = `profiles-${process.pid}-${Date.now()}`;
    const windowBucket = `aw-watcher-window_${suffix}`;
    const afkBucket = `aw-watcher-afk_${suffix}`;
    const workBucket = `aw-watcher-web-chrome_${suffix}_Work`;
    const homeBucket = `aw-watcher-web-chrome_${suffix}_Home`;
    const created: string[] = [];
    const event = (second: number, duration: number, data: Record<string, unknown>) => ({
      timestamp: new Date(Date.UTC(2026, 0, 1, 12, 0, second)).toISOString(),
      duration,
      data,
    });
    const site = (name: string) => ({ url: `https://${name}.example/`, title: name });
    try {
      for (const [id, type, events] of [
        [windowBucket, 'currentwindow', [event(0, 60, { app: 'Google-chrome', title: 'x' })]],
        [afkBucket, 'afkstatus', [event(0, 60, { status: 'not-afk' })]],
        [workBucket, 'web.tab.current', [event(0, 40, site('work'))]],
        [homeBucket, 'web.tab.current', [event(20, 40, site('home'))]],
      ] as const) {
        await request(`/buckets/${id}`, 'POST', {
          client: 'aw-webui-regression-test',
          type,
          hostname: suffix,
        });
        created.push(id);
        await request(`/buckets/${id}/events`, 'POST', events);
      }
      const query = fullDesktopQuery({
        bid_window: windowBucket,
        bid_afk: afkBucket,
        bid_browsers: [workBucket, homeBucket],
        filter_afk: true,
        include_audible: false,
        categories: [],
        filter_categories: [],
      });
      const result = await request('/query/', 'POST', {
        timeperiods: ['2026-01-01T12:00:00Z/2026-01-01T12:01:00Z'],
        query,
      });
      expect(result[0].browser.duration).toBe(60);
      const seconds = result[0].browser.urls.map(e => [e.data.url, e.duration]);
      expect(Object.fromEntries(seconds)).toEqual({
        'https://work.example/': 40,
        'https://home.example/': 20,
      });
    } finally {
      for (const id of created) {
        await request(`/buckets/${id}`, 'DELETE');
      }
    }
  });
});
