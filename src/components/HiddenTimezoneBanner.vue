<template lang="pug">
b-alert.my-2(
  v-if="isVisible"
  variant="warning"
  show
  dismissible
  :dismiss-label="$t('ui.notices.close')"
  data-testid="hidden-timezone"
  @dismissed="dismiss"
)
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
import { browserHidesTimezone, exemptedDomains } from '~/util/hiddenTimezone';

// Kept in this browser, not on the server: other browsers may show the right time.
const DISMISSED_KEY = 'aw-hidden-timezone-dismissed';

export default {
  name: 'hidden-timezone-banner',
  data() {
    return {
      isVisible: false,
      value: exemptedDomains(window.location.hostname),
    };
  },
  mounted() {
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(DISMISSED_KEY) === 'true';
    } catch {
      // Storage may be unavailable; then the notice comes back with every visit.
    }
    this.isVisible = !dismissed && browserHidesTimezone();
  },
  methods: {
    dismiss() {
      this.isVisible = false;
      try {
        localStorage.setItem(DISMISSED_KEY, 'true');
      } catch {
        // Dismissed until the next visit.
      }
    },
  },
};
</script>
