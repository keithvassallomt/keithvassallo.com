<script setup>
// The gaps the AI left for Keith's own words (docs/blog-admin-plan.md, stage 9): things only
// he can supply, such as what he saw or what something cost him. What he types goes into the
// post word for word. The draft's questions for him are in the Revise panel.
import { computed, reactive } from 'vue';
import { findGaps } from '../../lib/post-checks.mjs';
import Icon from '../Icon.vue';

const props = defineProps({
  body: { type: String, required: true },
  locked: { type: Boolean, default: false },
});
const emit = defineEmits(['fill', 'go']);

// Keyed by label, not line, so filling one gap doesn't lose what's typed in the next
const gaps = computed(() => {
  const seen = {};
  return findGaps(props.body).map((gap) => {
    seen[gap.label] = (seen[gap.label] ?? 0) + 1;
    return { ...gap, key: `${gap.label}#${seen[gap.label]}` };
  });
});
const drafts = reactive({});

function fill(gap) {
  emit('fill', { gap, text: drafts[gap.key] });
  delete drafts[gap.key];
}
</script>

<template>
  <div class="foryou">
    <p class="sec intro">Only you can supply these, so the AI left them for you rather than make them up.</p>

    <section v-if="gaps.length" class="group" aria-labelledby="fy-gaps">
      <h2 id="fy-gaps" class="label">Gaps to fill ({{ gaps.length }})</h2>
      <p class="muted small">Publishing waits until they're filled. What you write goes into the post exactly as you type it.</p>
      <div v-for="gap in gaps" :key="gap.key" class="card item gap">
        <div class="top">
          <span class="chip yellow">Fill in</span>
          <strong>{{ gap.label }}</strong>
          <button type="button" class="where" @click="emit('go', gap.start)">Line {{ gap.start }}</button>
        </div>
        <label :for="`gap-${gap.key}`" class="sec">{{ gap.question }}</label>
        <textarea :id="`gap-${gap.key}`" v-model="drafts[gap.key]" class="inp" rows="3" placeholder="In your words" :readonly="locked"></textarea>
        <button type="button" class="btn put" :disabled="locked || !drafts[gap.key]?.trim()" @click="fill(gap)"><Icon name="check" />Put it in</button>
      </div>
    </section>

    <div v-else class="card passing"><Icon name="check" />Nothing is waiting for you.</div>
  </div>
</template>

<style scoped>
.foryou {
  padding: 18px 20px 28px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.intro,
.small {
  margin: 0;
  font-size: 14px;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.label {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--secondary);
}

.item {
  padding: 14px 14px 12px;
  background: var(--ground);
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 14px;
}

.top strong {
  color: var(--text);
}

.gap {
  border-color: rgba(242, 204, 96, 0.35);
}

.top {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.chip.yellow {
  color: var(--yellow);
  background: rgba(242, 204, 96, 0.12);
}

.where {
  margin-left: auto;
  border: 0;
  background: none;
  padding: 4px 0;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  color: var(--secondary);
  cursor: pointer;
}

.where:hover {
  color: var(--text);
  text-decoration: underline;
}

.put {
  align-self: flex-start;
  background: var(--yellow);
  border-color: var(--yellow);
  color: var(--ground);
}

.passing {
  padding: 14px 16px;
  display: flex;
  gap: 10px;
  align-items: center;
  color: var(--green);
}
</style>
