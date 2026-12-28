import { countInput } from '~/util/inputCounts';

const HOUR = 3600 * 1000;
const iso = (time: number) => new Date(time).toISOString();

/** A server that, like the real ones, returns every event that overlaps the range. */
function server(events: { id: number; time: number; presses?: number; clicks?: number }[]) {
  return jest.fn(async (_bucket: string, { start, end }: { start: Date; end: Date }) =>
    events
      .filter(e => e.time < end.getTime() && e.time + 5000 > start.getTime())
      .map(({ id, time, ...data }) => ({
        id,
        // cut off at the start of the range
        timestamp: iso(Math.max(time, start.getTime())),
        data,
      }))
  );
}

describe('countInput', () => {
  const day = new Date('2026-03-10T00:00:00').getTime();

  test('adds up presses and clicks per hour of a day', async () => {
    const getEvents = server([
      { id: 1, time: day + 9 * HOUR, presses: 10, clicks: 1 },
      { id: 2, time: day + 9 * HOUR + 5000, presses: 5, clicks: 0 },
      // starts in one hour and ends in the next: counted once, where it starts
      { id: 3, time: day + 10 * HOUR - 2000, presses: 100 },
      { id: 4, time: day + 23 * HOUR, clicks: 7 },
    ]);
    const counts = await countInput(['a'], { start: iso(day), length: [1, 'day'] }, getEvents);
    expect(counts.presses).toHaveLength(24);
    expect(counts.presses[9]).toBe(115);
    expect(counts.presses[10]).toBe(0);
    expect(counts.clicks[9]).toBe(1);
    expect(counts.clicks[23]).toBe(7);
  });

  test('counts an event on the border of two requests once', async () => {
    const border = day + 7 * 24 * HOUR;
    const getEvents = server([
      { id: 1, time: border - 2000, presses: 3 },
      { id: 2, time: border + 5000, presses: 4 },
    ]);
    const counts = await countInput(['a'], { start: iso(day), length: [30, 'days'] }, getEvents);
    expect(getEvents).toHaveBeenCalledTimes(5);
    expect(counts.presses).toHaveLength(30);
    expect(counts.presses.reduce((a, b) => a + b)).toBe(7);
  });

  test('adds up several devices, also when their events have the same ids', async () => {
    const getEvents = server([{ id: 1, time: day, presses: 2 }]);
    const counts = await countInput(['a', 'b'], { start: iso(day), length: [1, 'day'] }, getEvents);
    expect(counts.presses[0]).toBe(4);
  });

  test('does not ask for the future', async () => {
    const getEvents = server([]);
    await countInput(['a'], { start: iso(Date.now() + HOUR), length: [1, 'day'] }, getEvents);
    expect(getEvents).not.toHaveBeenCalled();
    await countInput(['a'], { start: iso(Date.now() - HOUR), length: [1, 'year'] }, getEvents);
    expect(getEvents).toHaveBeenCalledTimes(1);
  });

  test('stops loading when nobody waits for it anymore', async () => {
    const getEvents = server([]);
    const counts = await countInput(
      ['a'],
      { start: iso(day), length: [30, 'days'] },
      getEvents,
      () => false
    );
    expect(counts).toBeNull();
    expect(getEvents).toHaveBeenCalledTimes(1);
  });
});
