<script setup>
// The cards beside a draft: the pitches the run didn't write, or the other angles Keith's
// own topic could have taken. He can have one written instead of the draft, keep one for
// another week, or ask for a fresh batch of pitches. The draft the cards came with stays in
// History whatever he picks.
import { computed } from 'vue';
import Icon from '../Icon.vue';

const props = defineProps({
  pitches: { type: Array, required: true },
  busy: { type: Boolean, default: false },
  locked: { type: Boolean, default: false },
  error: { type: String, default: '' },
});
const emit = defineEmits(['write', 'later', 'fresh']);

const FORMS = { take: 'Opinion', showcase: 'Showcase', 'build-story': 'Build story', classroom: 'From the classroom', explainer: 'Explainer', tutorial: 'Tutorial' };

const angles = computed(() => props.pitches.some((card) => card.kind === 'angle'));
const written = computed(() => props.pitches.find((card) => card.state === 'written') ?? null);
const others = computed(() => props.pitches.filter((card) => card.state !== 'written'));

function write(card) {
  if (confirm(`Write "${card.title}" instead? It replaces this draft, which stays in History. It costs about as much as the first run did.`)) emit('write', card.id);
}
</script>

<template>
  <div class="pitches">
    <p class="sec intro">
      <template v-if="angles">Your topic could have gone a few ways. The AI wrote the first angle. Pick another and it writes that one instead, from the same research.</template>
      <template v-else>The AI pitched these and wrote the one it thought best. Have another written instead, or keep one for another week.</template>
    </p>

    <div v-if="written" class="card item now">
      <div class="top"><span class="chip green">This draft</span><span class="chip">{{ FORMS[written.form] ?? written.form }}</span><span v-if="written.from_commits" class="chip">From your work</span></div>
      <strong class="title hd">{{ written.title }}</strong>
      <p>{{ written.take }}</p>
    </div>

    <div v-for="card in others" :key="card.id" class="card item">
      <div class="top">
        <span class="chip">{{ FORMS[card.form] ?? card.form }}</span>
        <span v-if="card.from_commits" class="chip">From your work</span>
        <span v-if="card.state === 'later'" class="chip yellow">In your ideas</span>
      </div>
      <strong class="title hd">{{ card.title }}</strong>
      <p>{{ card.take }}</p>
      <p v-if="card.why_care" class="muted">{{ card.why_care }}</p>
      <p v-if="card.opening_line" class="opening">"{{ card.opening_line }}"</p>
      <p v-if="card.needs_from_keith" class="muted">Needs from you: {{ card.needs_from_keith }}</p>
      <div class="row">
        <button type="button" class="btn small btn-ai" :disabled="busy || locked" @click="write(card)"><Icon name="sparkles" />Write this instead</button>
        <button v-if="card.state === 'open'" type="button" class="btn small" :disabled="busy || locked" @click="emit('later', card.id)"><Icon name="idea" />Later</button>
      </div>
    </div>

    <p v-if="error" class="bad" role="alert">{{ error }}</p>
    <template v-if="!angles">
      <button type="button" class="btn fresh" :disabled="busy || locked" @click="emit('fresh')"><Icon name="restore" />Fresh batch</button>
      <p class="muted small">None of them? A fresh batch costs about 10 cents, takes a few minutes and leaves the draft alone. What you pick, keep and pass over teaches the AI what to pitch next time.</p>
    </template>
  </div>
</template>

<style scoped>
.pitches {
  padding: 18px 20px 28px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.intro,
.small {
  margin: 0;
  font-size: 14px;
}

.item {
  padding: 14px 14px 12px;
  background: var(--ground);
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 14px;
}

.item p {
  margin: 0;
}

.item.now {
  border-color: #2f5a3b;
}

.top,
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.title {
  font-size: 17px;
  line-height: 1.3;
  color: var(--text);
}

.opening {
  font-style: italic;
  color: var(--secondary);
  padding-left: 10px;
  border-left: 3px solid var(--line-strong);
}

.chip {
  color: var(--secondary);
  background: rgba(138, 147, 161, 0.14);
}

.chip.green {
  color: var(--green);
  background: rgba(140, 212, 156, 0.12);
}

.chip.yellow {
  color: var(--yellow);
  background: rgba(242, 204, 96, 0.12);
}

.btn.small {
  min-height: 40px;
  padding: 0 12px;
  font-size: 14px;
}

.fresh {
  align-self: flex-start;
}

.bad {
  color: var(--red);
  margin: 0;
}
</style>
