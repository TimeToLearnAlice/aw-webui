import moment from 'moment';
import { buildTooltip } from '~/util/tooltip';

describe('buildTooltip', () => {
  const timestamp = '2024-06-15T12:00:00Z';

  test('renders currentwindow app and title', () => {
    const html = buildTooltip(
      { type: 'currentwindow' },
      {
        timestamp,
        duration: 5,
        data: { app: 'Firefox', title: 'ActivityWatch' },
      }
    );
    expect(html).toContain('Firefox');
    expect(html).toContain('ActivityWatch');
    expect(html).toContain('Start');
    expect(html).toContain('Duration');
  });

  test('renders web tab title and url', () => {
    const html = buildTooltip(
      { type: 'web.tab.current' },
      {
        timestamp,
        duration: 12,
        data: { title: 'Inbox', url: 'https://mail.example.com' },
      }
    );
    expect(html).toContain('Inbox');
    expect(html).toContain('https://mail.example.com');
  });

  test('falls back to JSON data for unknown bucket types', () => {
    const html = buildTooltip(
      { type: 'unknown.bucket' },
      {
        timestamp,
        duration: 1,
        data: { custom: 'payload' },
      }
    );
    expect(html).toContain('payload');
  });

  describe('an event cut at the limits of the period shown', () => {
    // As sent by the page: with milliseconds, which the request leaves out.
    const period = [moment('2024-06-15T13:00:00.700'), moment('2024-06-15T14:00:00.700')];
    const popup = (timestamp: string, duration: number) =>
      buildTooltip({ type: 'test' }, { timestamp, duration, data: {} }, '24h', period);

    test('says that it began earlier', () => {
      const html = popup('2024-06-15T13:00:00', 1800);
      expect(html).toContain('<td>13:00:00 or earlier</td>');
      expect(html).toContain('<td>13:30:00</td>');
      expect(html).toContain('<td>30m 0s or more</td>');
    });

    test('says that it went on', () => {
      const html = popup('2024-06-15T13:30:00', 1800);
      expect(html).toContain('<td>13:30:00</td>');
      expect(html).toContain('<td>14:00:00 or later</td>');
      expect(html).toContain('<td>30m 0s or more</td>');
    });

    test('gives plain times for an event inside the period', () => {
      const html = popup('2024-06-15T13:00:02', 3596);
      expect(html).not.toMatch(/or (earlier|later|more)/);
    });

    test.each([undefined, null])('gives plain times when the period is %s', none => {
      const event = { timestamp: '2024-06-15T13:00:00', duration: 1800, data: {} };
      expect(buildTooltip({ type: 'test' }, event, '24h', none)).toContain('<td>13:00:00</td>');
    });
  });

  describe('time format', () => {
    const event = { timestamp: '2024-06-15T13:05:09', duration: 60, data: {} };

    test('shows 24-hour times by default', () => {
      const html = buildTooltip({ type: 'test' }, event);
      expect(html).toContain('<td>13:05:09</td>');
      expect(html).toContain('<td>13:06:09</td>');
    });

    test('shows 12-hour times when asked', () => {
      const html = buildTooltip({ type: 'test' }, event, '12h');
      expect(html).toContain('<td>1:05:09 PM</td>');
      expect(html).toContain('<td>1:06:09 PM</td>');
    });

    test('keeps the date on events spanning midnight', () => {
      const html = buildTooltip(
        { type: 'test' },
        { timestamp: '2024-06-15T23:30:00', duration: 3600, data: {} },
        '12h'
      );
      expect(html).toContain('<td>2024-06-15 11:30:00 PM</td>');
      expect(html).toContain('<td>2024-06-16 12:30:00 AM</td>');
    });
  });
});
