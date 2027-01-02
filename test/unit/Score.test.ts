import { mount, RouterLinkStub } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { i18n } from '~/i18n';
import ScoreComponent from '~/visualizations/Score.vue';
import { useActivityStore } from '~/stores/activity';
import { useCategoryStore } from '~/stores/categories';

const Score: any = ScoreComponent;

const mountScore = (workData: Record<string, unknown> | undefined) => {
  useCategoryStore().load([
    { name: ['Work'], rule: { type: 'regex', regex: 'GitHub' }, data: workData },
    { name: ['Media'], rule: { type: 'regex', regex: 'YouTube' } },
  ]);
  // What the server returns: two hours of work, half an hour of media.
  useActivityStore().query_window_completed({
    cat_events: [
      { timestamp: '', duration: 7200, data: { $category: ['Work'] } },
      { timestamp: '', duration: 1800, data: { $category: ['Media'] } },
    ],
  });
  return mount(Score, {
    i18n,
    stubs: { icon: true, 'b-tooltip': true, RouterLink: RouterLinkStub },
  });
};

describe('Score without scored categories', () => {
  beforeEach(() => setActivePinia(createPinia()));

  test('says how to set a score instead of showing two empty lists', () => {
    const wrapper = mountScore({ color: '#0F0' });
    const hint = wrapper.find('[data-testid="no-scores"]');
    expect(hint.text()).toContain('None of your categories has a score yet');
    expect(hint.text()).toContain('Inherit parent score');
    expect(wrapper.findComponent(RouterLinkStub).props('to')).toBe('/settings/categorization');
    expect(wrapper.text()).not.toContain('Top productive');
  });

  test.each([10, -2, 0, '5'])('shows the lists once a category has the score %p', score => {
    const wrapper = mountScore({ score });
    expect(wrapper.find('[data-testid="no-scores"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Top productive');
    expect(wrapper.text()).toContain('Top distracting');
  });

  test('adds up hours times score', () => {
    expect(mountScore({ score: 10 }).find('.score-value').text()).toBe('+20.0');
  });
});
