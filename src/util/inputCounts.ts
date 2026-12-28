import _ from 'lodash';
import { TimePeriod, timeperiodEnd, timeperiodsForBarchart } from '~/util/timeperiod';

/** Bucket type of aw-watcher-input. */
export const INPUT_BUCKET_TYPE = 'os.hid.input';

/** Key presses and mouse clicks, one number per bar of the bar chart. */
export interface InputCounts {
  presses: number[];
  clicks: number[];
}

interface RecordedInput {
  id?: number;
  timestamp: string | Date;
  data: { presses?: number; clicks?: number };
}

type GetEvents = (
  bucketId: string,
  params: { start: Date; end: Date; limit: number }
) => Promise<RecordedInput[]>;

// aw-watcher-input saves an event every few seconds, so a year has about a
// million. The server can't add them up; load them in pieces and keep the sums.
const CHUNK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Adds up the input in `bucketIds`, for each bar that TimelineBarChart draws for
 * `timeperiod`. Returns null when `isCurrent` says that nobody waits for it anymore.
 */
export async function countInput(
  bucketIds: string[],
  timeperiod: TimePeriod,
  getEvents: GetEvents,
  isCurrent: () => boolean = () => true
): Promise<InputCounts | null> {
  const starts = timeperiodsForBarchart(timeperiod).map(p => new Date(p.start).getTime());
  const counts = { presses: starts.map(() => 0), clicks: starts.map(() => 0) };
  const first = new Date(timeperiod.start).getTime();
  // Nothing is recorded in the future
  const end = Math.min(timeperiodEnd(timeperiod).valueOf(), Date.now());

  for (const bucketId of bucketIds) {
    let seen = new Set<number>();
    for (let start = first; start < end; start += CHUNK_MS) {
      const events = await getEvents(bucketId, {
        start: new Date(start),
        end: new Date(Math.min(start + CHUNK_MS, end)),
        limit: -1,
      });
      if (!isCurrent()) return null;
      for (const event of events) {
        // An event across the border of two pieces is in both
        if (event.id !== undefined && seen.has(event.id)) continue;
        const time = new Date(event.timestamp).getTime();
        const bar = Math.max(0, _.sortedLastIndex(starts, time) - 1);
        counts.presses[bar] += event.data.presses || 0;
        counts.clicks[bar] += event.data.clicks || 0;
      }
      seen = new Set(events.map(e => e.id));
    }
  }
  return counts;
}
