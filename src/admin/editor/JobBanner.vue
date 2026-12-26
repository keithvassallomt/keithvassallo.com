<script setup>
// Follows a site job (publish, update, unpublish, delete, pin) as it runs, from the job's
// record, which the site runner updates at each stage.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import Icon from '../Icon.vue';

const props = defineProps({ job: { type: Object, required: true }, slug: { type: String, default: '' } });
const emit = defineEmits(['finished', 'dismiss', 'cancel']);

const STAGES = {
  publish: [['queued', 'Waiting to start'], ['preparing', 'Getting the post ready'], ['building', 'Checking the site builds'], ['committing', 'Committing to main'], ['deploying', 'Deploying'], ['live', 'Live']],
  unpublish: [['queued', 'Waiting to start'], ['preparing', 'Taking it out'], ['building', 'Checking the site builds'], ['committing', 'Committing to main'], ['deploying', 'Deploying'], ['live', 'Off the site']],
  pin: [['queued', 'Waiting to start'], ['preparing', 'Setting the pin'], ['building', 'Checking the site builds'], ['committing', 'Committing to main'], ['deploying', 'Deploying'], ['live', 'Done']],
};
STAGES.delete = STAGES.unpublish;
// Pitches run only when the post has no topic, and the punch-up only when the bus test's reader wasn't held
STAGES.generate = [
  ['queued', 'Waiting to start'],
  ['starting', 'Starting'],
  ['pitching', 'Pitches, if it has no topic'],
  ['researching', 'Research'],
  ['drafting', 'Writing, with the checks and build'],
  ['reviewing', 'Bus test'],
  ['punching', 'Punch-up, if it needs one'],
  ['factchecking', 'Fact check'],
  ['cover', 'Cover'],
  ['checking', 'Checks and build'],
  ['saving', 'Saving'],
];
STAGES.revise = [['queued', 'Waiting to start'], ['starting', 'Starting'], ['revising', 'Revising, with the checks and build'], ['saving', 'Saving']];
// A rewrite is a new draft, so it meets the bus test's reader as a first draft does
const REWRITE = [['queued', 'Waiting to start'], ['starting', 'Starting'], ['revising', 'Rewriting, with the checks and build'], ['reviewing', 'Bus test'], ['punching', 'Punch-up, if it needs one'], ['saving', 'Saving']];
// A fresh batch of pitches writes nothing
const PITCHES = [['queued', 'Waiting to start'], ['starting', 'Starting'], ['pitching', 'Pitches'], ['saving', 'Saving']];
STAGES.cover = [['queued', 'Waiting to start'], ['starting', 'Starting'], ['cover', 'Drawing the cover'], ['saving', 'Saving']];
const TITLES = {
  publish: 'Publishing',
  unpublish: 'Unpublishing',
  delete: 'Deleting from the live site',
  pin: 'Changing the pin',
  generate: 'Generating',
  revise: 'Revising',
  cover: 'Drawing a new cover',
};
const AI = new Set(['generate', 'revise', 'cover']);

const current = ref({ ...props.job });
let timer = null;

const rewriting = computed(() => current.value.kind === 'revise' && current.value.params?.scope === 'rewrite');
const pitching = computed(() => current.value.kind === 'generate' && !!current.value.params?.pitchOnly);
const title = computed(() => (pitching.value ? 'Pitching a fresh batch' : rewriting.value ? 'Rewriting' : TITLES[current.value.kind]));

const steps = computed(() => {
  const list = pitching.value ? PITCHES : rewriting.value ? REWRITE : (STAGES[current.value.kind] ?? STAGES.publish);
  const shown = current.value.dryRun ? list.slice(0, 3) : list;
  const at = shown.findIndex(([stage]) => stage === current.value.stage);
  return shown.map(([stage, label], index) => ({
    label,
    state: current.value.status === 'done' ? 'done' : index < at ? 'done' : index === at ? (current.value.status === 'failed' ? 'failed' : 'now') : 'later',
  }));
});

const finished = computed(() => ['done', 'failed', 'cancelled'].includes(current.value.status));
const doneTitle = computed(() => {
  const { kind, outcome } = current.value;
  if (kind === 'generate') {
    if (outcome === 'skip') return 'No post this time: nothing met the editorial bar';
    if (outcome === 'ask') return 'It needs your angle before it writes. Answer below.';
    if (outcome === 'pitches') return 'The fresh pitches are in';
    return 'The draft is ready';
  }
  if (kind === 'revise') return rewriting.value ? 'The rewrite is ready' : 'The revision is ready';
  if (kind === 'cover') return 'The new cover is ready';
  return kind === 'publish' ? 'Live' : 'Done';
});

async function poll() {
  try {
    current.value = await api(`/jobs/${props.job.id}`);
  } catch {
    // Try again on the next tick
  }
  if (finished.value) emit('finished', current.value);
  else timer = setTimeout(poll, 3000);
}

onMounted(() => {
  if (!finished.value) poll();
});
onBeforeUnmount(() => clearTimeout(timer));
watch(
  () => props.job.id,
  () => {
    clearTimeout(timer);
    current.value = { ...props.job };
    if (!finished.value) poll();
  },
);
</script>

<template>
  <div class="card job" :class="current.status" role="status">
    <div class="top">
      <strong>
        <template v-if="current.status === 'failed'">{{ title ?? 'The job' }} stopped</template>
        <template v-else-if="current.status === 'done' && current.dryRun">The build passed. Nothing was published.</template>
        <template v-else-if="current.status === 'cancelled'">Cancelled</template>
        <template v-else-if="current.status === 'done'">{{ doneTitle }}</template>
        <template v-else>{{ title ?? 'Working' }}{{ current.dryRun ? ' (checking only)' : '' }}</template>
      </strong>
      <span class="links">
        <a v-if="current.status === 'done' && current.kind === 'publish' && !current.dryRun && slug" :href="`https://keithvassallo.com/blog/${slug}`" target="_blank" rel="noopener">View it<Icon name="external" /></a>
        <a v-if="current.runUrl" :href="current.runUrl" target="_blank" rel="noopener">Log</a>
        <button v-if="!finished && AI.has(current.kind)" type="button" class="btn small cancel" @click="emit('cancel', current)">Cancel</button>
        <button v-if="finished" type="button" class="close" aria-label="Dismiss" @click="emit('dismiss')"><Icon name="close" /></button>
      </span>
    </div>
    <ol v-if="!finished || current.status === 'failed'" class="steps">
      <li v-for="step in steps" :key="step.label" :class="step.state">
        <span class="dot"><Icon v-if="step.state === 'done'" name="check" /><Icon v-else-if="step.state === 'failed'" name="close" /></span>{{ step.label }}
      </li>
    </ol>
    <p v-if="current.status === 'failed'" class="error">{{ current.error }}</p>
    <p v-if="current.status === 'done' && current.outcome === 'skip'" class="muted reason">{{ current.reason }}</p>
    <p v-if="!finished && AI.has(current.kind)" class="muted reason">You can leave this page. The post stays locked until it finishes.</p>
  </div>
</template>

<style scoped>
.job {
  margin: 12px 20px 0;
  padding: 12px 16px;
  border-color: #3a4352;
}

.job.done {
  border-color: #2f5a3b;
  background: #121c16;
}

.job.failed {
  border-color: #5a2e2c;
  background: #1a1214;
}

.top {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}

.top strong {
  color: var(--text);
}

.links {
  display: flex;
  gap: 14px;
  align-items: center;
  font-weight: 700;
}

.links a {
  display: inline-flex;
  gap: 4px;
  align-items: center;
}

.close {
  display: inline-flex;
  border: 0;
  background: none;
  color: var(--muted);
  cursor: pointer;
  padding: 4px;
}

.steps {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  font-size: 14px;
  color: var(--muted);
}

.steps li {
  display: flex;
  gap: 6px;
  align-items: center;
}

.steps .dot {
  display: inline-flex;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 1px solid var(--line-strong);
  align-items: center;
  justify-content: center;
}

.steps .dot .ic {
  width: 12px;
  height: 12px;
}

.steps .done {
  color: var(--green);
}

.steps .done .dot {
  border-color: var(--green);
}

.steps .now {
  color: var(--text);
}

.steps .now .dot {
  border-color: var(--pink);
  background: var(--pink);
}

.steps .failed {
  color: var(--red);
}

.btn.small {
  min-height: 34px;
  padding: 0 12px;
  font-size: 14px;
}

.cancel {
  color: var(--red);
}

.reason {
  margin: 8px 0 0;
  font-size: 14px;
}

.error {
  margin: 10px 0 0;
  color: var(--red);
  white-space: pre-wrap;
  font-size: 14px;
}
</style>
