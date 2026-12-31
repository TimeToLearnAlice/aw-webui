<template lang="pug">
//- Rendered inside the notice host's modal, so it never shifts the page layout.
b-alert(v-if="isVisible" variant="warning" show data-testid="hidden-timezone")
  b {{ $t('ui.hiddenTimezone.title') }}
  br
  | {{ $t('ui.hiddenTimezone.effect') }}{{ ' ' }}
  i18n(path="ui.hiddenTimezone.fix" tag="span")
    template(v-slot:page)
      code about:config
    template(v-slot:setting)
      code.text-break privacy.resistFingerprinting.exemptedDomains
    template(v-slot:value)
      code.text-break {{ value }}
</template>

<script lang="ts">
import { mapState } from 'pinia';
import { useNoticesStore } from '~/stores/notices';
import { useSettingsStore } from '~/stores/settings';
import { browserHidesTimezone, exemptedDomains } from '~/util/hiddenTimezone';

const NOTICE_ID = 'hidden-timezone';
// Let the page draw first: the wrong times are what the notice explains.
const OPEN_AFTER_MS = 2000;

export default {
  name: 'hidden-timezone-notice',
  data() {
    return {
      isVisible: browserHidesTimezone(),
      value: exemptedDomains(window.location.hostname),
      openTimer: null as ReturnType<typeof setTimeout> | null,
    };
  },
  computed: {
    ...mapState(useNoticesStore, { hostOpen: 'isOpen' }),
  },
  watch: {
    hostOpen(isOpen: boolean) {
      if (isOpen) this.recordShown();
    },
  },
  mounted() {
    if (!this.isVisible) return;
    const notices = useNoticesStore();
    notices.publish(NOTICE_ID);
    if (notices.isOpen) this.recordShown();
    // Every time on the page is wrong, so this opens by itself, but only once. Later it waits
    // behind the bell. Kept on the server, because LibreWolf forgets website data on exit.
    else if (!useSettingsStore().hiddenTimezoneNoticeShown) {
      this.openTimer = setTimeout(() => notices.open(), OPEN_AFTER_MS);
    }
  },
  beforeDestroy() {
    this.cancelOpen();
    useNoticesStore().withdraw(NOTICE_ID);
  },
  methods: {
    cancelOpen() {
      if (this.openTimer) clearTimeout(this.openTimer);
      this.openTimer = null;
    },
    async recordShown() {
      this.cancelOpen();
      const settings = useSettingsStore();
      if (!this.isVisible || settings.hiddenTimezoneNoticeShown) return;
      try {
        await settings.update({ hiddenTimezoneNoticeShown: true });
      } catch (err) {
        console.error('Unable to save that the time zone notice was shown:', err);
      }
    },
  },
};
</script>
