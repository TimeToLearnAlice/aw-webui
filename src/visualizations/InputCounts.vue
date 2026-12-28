<template lang="pug">
div
  b-alert.small.px-2.py-1(v-if="error" show variant="danger") {{ error }}
  div(v-else)
    div.small.mb-2(v-if="datasets && datasets.length > 0")
      span.d-inline-block.mr-3(v-for="d in datasets" :key="d.label")
        span.swatch(:style="{ backgroundColor: d.backgroundColor }")
        | {{ d.label }}: #[b {{ total(d.data) }}]
    aw-timeline-barchart(
      v-if="timeperiod"
      :datasets="datasets"
      :timeperiod_start="timeperiod.start"
      :timeperiod_length="timeperiod.length"
      :timeperiod_offset="timeperiod.offset"
      :counts="true"
      :height="200"
    )
</template>

<script lang="ts">
import _ from 'lodash';
import axios from 'axios';
import { i18n } from '~/i18n';
import { useActivityStore } from '~/stores/activity';
import { getClient } from '~/util/awclient';
import { countInput, InputCounts } from '~/util/inputCounts';

export default {
  name: 'aw-input-counts',
  props: {
    bucketIds: { type: Array as () => string[], default: () => [] },
  },
  data() {
    return {
      activityStore: useActivityStore(),
      counts: null as InputCounts | null,
      error: '',
      loadGeneration: 0,
    };
  },
  computed: {
    timeperiod() {
      const options = this.activityStore.query_options;
      return options ? options.timeperiod : null;
    },
    request() {
      return { options: this.activityStore.query_options, bucketIds: this.bucketIds };
    },
    // As TimelineBarChart wants it: [] while loading, null when there is nothing to show
    datasets() {
      if (!this.counts) return [];
      const { presses, clicks } = this.counts;
      if (_.sum(presses) + _.sum(clicks) === 0) return null;
      return [
        { label: this.$t('visualizations.keyPresses'), backgroundColor: '#4e79a7', data: presses },
        { label: this.$t('visualizations.mouseClicks'), backgroundColor: '#f28e2b', data: clicks },
      ];
    },
  },
  watch: {
    request(now, before) {
      // The page reads the list of buckets again every minute. Only another
      // period, another device or Refresh (new options) needs a new count.
      if (now.options === before.options && _.isEqual(now.bucketIds, before.bucketIds)) return;
      this.load();
    },
  },
  mounted() {
    this.load();
  },
  beforeDestroy() {
    // Stop a load of many pieces that nobody waits for
    this.loadGeneration++;
  },
  methods: {
    total(data: number[]): string {
      return _.sum(data).toLocaleString(i18n.locale);
    },
    async load() {
      const generation = ++this.loadGeneration;
      const isCurrent = () => generation === this.loadGeneration;
      this.counts = null;
      this.error = '';
      if (!this.timeperiod) return;
      try {
        const counts = await countInput(
          this.bucketIds,
          this.timeperiod,
          (id, params) => getClient().getEvents(id, params),
          isCurrent
        );
        if (isCurrent()) this.counts = counts;
      } catch (err) {
        // Refresh cancels all requests first and sets new options later: keep "Loading"
        if (!isCurrent() || axios.isCancel(err)) return;
        console.error(err);
        this.error = err?.message || this.$t('ui.topBucket.loadError');
      }
    },
  },
};
</script>

<style scoped>
.swatch {
  display: inline-block;
  width: 0.8em;
  height: 0.8em;
  margin-right: 0.35em;
  border-radius: 2px;
}
</style>
