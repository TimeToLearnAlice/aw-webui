import { createLocalVue, mount } from '@vue/test-utils';
import BootstrapVue from 'bootstrap-vue';
import HiddenTimezoneBanner from '~/components/HiddenTimezoneBanner.vue';
import { browserHidesTimezone, exemptedDomains } from '~/util/hiddenTimezone';
import { i18n } from '~/i18n';

const localVue = createLocalVue();
localVue.use(BootstrapVue);

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/146.0.0.0 Safari/537.36';
const zone = (timeZone: string) =>
  jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockReturnValue({ resolvedOptions: () => ({ timeZone }) } as any);
// Sizes as measured in Firefox 162 and LibreWolf 162, with and without resistFingerprinting.
const page = (userAgent = FIREFOX, screenSize = [1200, 600], outer = [1200, 600]) =>
  ({
    navigator: { userAgent },
    screen: { width: screenSize[0], height: screenSize[1] },
    innerWidth: 1200,
    innerHeight: 600,
    outerWidth: outer[0],
    outerHeight: outer[1],
  } as any);

afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
});

describe('browserHidesTimezone', () => {
  test.each(['Atlantic/Reykjavik', 'UTC'])('sees resistFingerprinting (%s)', name => {
    zone(name);
    expect(browserHidesTimezone(page())).toBe(true);
  });

  test('says nothing when the time zone is shown', () => {
    zone('Asia/Tokyo');
    expect(browserHidesTimezone(page())).toBe(false);
  });

  test.each([
    ['screen is wider', [1366, 600], [1200, 600]],
    ['screen is taller', [1200, 768], [1200, 600]],
    ['window is wider', [1200, 600], [1216, 600]],
    ['window is taller', [1200, 600], [1200, 686]],
  ])('says nothing to people who live in Iceland: the %s than the page', (_, screenSize, outer) => {
    zone('Atlantic/Reykjavik');
    expect(browserHidesTimezone(page(FIREFOX, screenSize, outer))).toBe(false);
  });

  test('says nothing in other browsers, where the setting does not exist', () => {
    zone('UTC');
    expect(browserHidesTimezone(page(CHROME))).toBe(false);
  });
});

test.each([
  ['localhost', 'localhost,127.0.0.1'],
  ['127.0.0.1', 'localhost,127.0.0.1'],
  ['nas.local', 'localhost,127.0.0.1,nas.local'],
  ['[::1]', 'localhost,127.0.0.1,::1'],
])('the setting for a page at %s', (hostname, value) => {
  expect(exemptedDomains(hostname)).toBe(value);
});

describe('hidden time zone banner', () => {
  const show = async () => {
    const wrapper = mount(HiddenTimezoneBanner, { localVue, i18n } as any);
    await wrapper.vm.$nextTick();
    return wrapper;
  };
  beforeEach(() => {
    jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(FIREFOX);
    Object.assign(window, { outerWidth: window.innerWidth, outerHeight: window.innerHeight });
    jest.spyOn(window.screen, 'width', 'get').mockReturnValue(window.innerWidth);
    jest.spyOn(window.screen, 'height', 'get').mockReturnValue(window.innerHeight);
  });

  test('names the setting and the address of this page', async () => {
    zone('Atlantic/Reykjavik');
    const wrapper = await show();
    expect(wrapper.text()).toContain(
      'set privacy.resistFingerprinting.exemptedDomains to localhost,127.0.0.1 and reload'
    );
  });

  test('stays away once it is closed', async () => {
    zone('Atlantic/Reykjavik');
    const wrapper = await show();
    await wrapper.find('button.close').trigger('click');
    expect(wrapper.find('.alert').exists()).toBe(false);
    expect((await show()).find('.alert').exists()).toBe(false);
  });

  test('is not there when the time zone is shown', async () => {
    zone('Asia/Tokyo');
    expect((await show()).find('.alert').exists()).toBe(false);
  });
});
