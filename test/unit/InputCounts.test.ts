import { shallowMount } from '@vue/test-utils';
import axios from 'axios';
import { createPinia, setActivePinia } from 'pinia';
import InputCounts from '~/visualizations/InputCounts.vue';
import { useActivityStore } from '~/stores/activity';

const mockGetEvents = jest.fn();
jest.mock('~/util/awclient', () => ({ getClient: () => ({ getEvents: mockGetEvents }) }));

const flush = () => new Promise(resolve => setTimeout(resolve));
const options = (date: string) => ({
  query_options: { timeperiod: { start: `${date}T00:00:00Z`, length: [1, 'day'] } },
});
const event = (presses: number) => ({
  id: 1,
  timestamp: '2026-03-10T09:00:00Z',
  data: { presses, clicks: 1 },
});

function mountCounts(): any {
  useActivityStore().$patch(options('2026-03-10') as any);
  return shallowMount(InputCounts, {
    propsData: { bucketIds: ['aw-watcher-input_pc'] },
    stubs: {
      'aw-timeline-barchart': true,
      'b-alert': { template: '<div class="alert"><slot /></div>' },
    },
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
  mockGetEvents.mockReset();
});

test('shows the totals', async () => {
  mockGetEvents.mockResolvedValue([event(1234)]);
  const wrapper = mountCounts();
  expect(wrapper.vm.datasets).toEqual([]);
  await flush();
  expect(wrapper.text()).toContain('Key presses: 1,234');
  expect(wrapper.text()).toContain('Mouse clicks: 1');
  wrapper.destroy();
});

test('says that there is no data on a day without input', async () => {
  mockGetEvents.mockResolvedValue([]);
  const wrapper = mountCounts();
  await flush();
  expect(wrapper.vm.datasets).toBeNull();
  wrapper.destroy();
});

test('loads again for another period or device, not for the same buckets read again', async () => {
  mockGetEvents.mockResolvedValue([event(5)]);
  const wrapper = mountCounts();
  await flush();
  await wrapper.setProps({ bucketIds: ['aw-watcher-input_pc'] });
  await flush();
  expect(mockGetEvents).toHaveBeenCalledTimes(1);
  await wrapper.setProps({ bucketIds: ['aw-watcher-input_laptop'] });
  await flush();
  expect(mockGetEvents).toHaveBeenCalledTimes(2);
  useActivityStore().$patch({ query_options: { ...useActivityStore().query_options } } as any);
  useActivityStore().query_options = options('2026-03-11').query_options as any;
  await flush();
  expect(mockGetEvents).toHaveBeenCalledTimes(3);
  wrapper.destroy();
});

test('an answer for the period before does not replace the new one', async () => {
  let answerOld: (events: any[]) => void;
  mockGetEvents.mockReturnValueOnce(new Promise(resolve => (answerOld = resolve)));
  mockGetEvents.mockResolvedValueOnce([event(7)]);
  const wrapper = mountCounts();
  useActivityStore().query_options = options('2026-03-11').query_options as any;
  await flush();
  answerOld([event(99)]);
  await flush();
  expect(wrapper.text()).toContain('Key presses: 7');
  wrapper.destroy();
});

test('shows an error, but not that Refresh canceled a request', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockGetEvents.mockRejectedValueOnce(new axios.CanceledError());
  const wrapper = mountCounts();
  await flush();
  expect(wrapper.find('.alert').exists()).toBe(false);
  mockGetEvents.mockRejectedValueOnce(new Error('Network Error'));
  useActivityStore().query_options = options('2026-03-11').query_options as any;
  await flush();
  expect(wrapper.find('.alert').text()).toBe('Network Error');
  wrapper.destroy();
});
