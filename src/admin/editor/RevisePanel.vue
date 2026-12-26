<script setup>
// The one place to change a draft with the AI. Keith says what should change, in his own
// words, and can pin notes to passages (select text in the preview, or tap a paragraph on a
// phone). The draft's questions for him are answered here too. A touch-up changes what he
// asked for and leaves the rest alone. A rewrite starts again from his brief. Every request
// joins the thread below, which the AI reads next time, so it doesn't undo an earlier one.
// The editor holds the request and choices, since this panel closes when another one opens.
import { computed } from 'vue';
import Icon from '../Icon.vue';
import ModelPicker from './ModelPicker.vue';

const props = defineProps({
  highlights: { type: Array, required: true },
  thread: { type: Array, default: () => [] },
  briefChanged: { type: Boolean, default: false },
  phone: { type: Boolean, default: false },
  locked: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
});
const emit = defineEmits(['remove', 'revise']);

const request = defineModel('request', { type: String, default: '' });
const scope = defineModel('scope', { type: String, default: 'touchup' });
const learn = defineModel('learn', { type: Boolean, default: true });
const choice = defineModel('choice', { type: Object, default: () => ({}) });
const questions = defineModel('questions', { type: Array, default: () => [] });

const asked = computed(() => questions.value.filter((question) => !question.left));
const leftOut = computed(() => questions.value.filter((question) => question.left));
const answered = computed(() => questions.value.filter((question) => question.answer.trim() && !question.left).length);
const settled = computed(() => answered.value + leftOut.value.length);
const rewrite = computed(() => scope.value === 'rewrite');
// A rewrite needs nothing new: the brief is enough to start again from
const ready = computed(() => rewrite.value || !!request.value.trim() || props.highlights.length > 0 || settled.value > 0 || props.briefChanged);

const sending = computed(() => {
  const parts = [];
  if (request.value.trim()) parts.push('your request');
  if (props.highlights.length) parts.push(`${props.highlights.length} ${props.highlights.length === 1 ? 'note' : 'notes'} on passages`);
  if (answered.value) parts.push(`${answered.value} ${answered.value === 1 ? 'answer' : 'answers'}`);
  if (leftOut.value.length) parts.push(`${leftOut.value.length} left out`);
  if (props.briefChanged) parts.push('your changes to the brief');
  if (!parts.length) return rewrite.value ? 'Starts again from your brief, with nothing new from you.' : 'Nothing to send yet.';
  return `Sends ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
});

const earlier = computed(() => [...props.thread].reverse());
const when = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
</script>

<template>
  <div class="revise">
    <label>
      <span class="label">What should change?</span>
      <textarea v-model="request" class="inp" rows="4" placeholder="Say it the way you'd say it to an editor. For example: this is about the wrong thing. Make it about the people who got hurt, not the tools." :readonly="locked"></textarea>
    </label>

    <div class="scope" role="radiogroup" aria-label="How much to change">
      <label :class="{ on: !rewrite }">
        <input v-model="scope" type="radio" value="touchup" />
        <span><strong>Touch up</strong><br /><span class="muted">Changes what you asked for and leaves the rest alone, your own edits included</span></span>
      </label>
      <label :class="{ on: rewrite }">
        <input v-model="scope" type="radio" value="rewrite" />
        <span><strong>Rewrite</strong><br /><span class="muted">Starts again from your brief and everything you've said here. For a draft that went the wrong way</span></span>
      </label>
    </div>

    <div class="group">
      <span class="label">Notes on passages ({{ highlights.length }})</span>
      <p v-if="!highlights.length" class="muted empty">{{ phone ? 'In Preview, tap a paragraph to pin a note to it.' : 'Select any text in the preview, then Add a note.' }}</p>
      <div v-for="(item, index) in highlights" :key="index" class="card note">
        <span class="num">{{ index + 1 }}</span>
        <div>
          <div class="quote">"{{ item.quote }}"</div>
          <div>{{ item.note }}</div>
        </div>
        <button type="button" class="close" :aria-label="`Delete note ${index + 1}`" @click="emit('remove', index)"><Icon name="close" /></button>
      </div>
    </div>

    <div v-if="questions.length" class="group">
      <span class="label">The AI's questions ({{ asked.length }})</span>
      <p class="muted empty">Answer the ones worth answering. Your answers save as you type and count as your own words.</p>
      <div v-for="question in asked" :key="question.id" class="card ask">
        <label :for="`q-${question.id}`">{{ question.text }}</label>
        <textarea :id="`q-${question.id}`" v-model="question.answer" class="inp" rows="2" placeholder="Your answer" :readonly="locked"></textarea>
        <button type="button" class="link" :disabled="locked" @click="question.left = true">Leave it out</button>
      </div>
      <div v-for="question in leftOut" :key="question.id" class="left">
        <span class="muted">Left out: {{ question.text }}</span>
        <button type="button" class="link" :disabled="locked" @click="question.left = false">Answer after all</button>
      </div>
    </div>

    <p v-if="error" class="bad" role="alert">{{ error }}</p>
    <button type="button" class="btn btn-ai go" :disabled="busy || locked || !ready || !choice.model" @click="emit('revise', { request, learn, choice, scope })">
      <Icon name="sparkles" />{{ rewrite ? 'Rewrite it' : 'Touch it up' }}
    </button>
    <p class="muted empty">{{ sending }} {{ rewrite ? 'The old draft stays in History.' : 'You see every change before it’s kept.' }}</p>

    <details class="advanced">
      <summary>Advanced: the model, and learning from this</summary>
      <ModelPicker v-model="choice" kind="revise" :images="false" />
      <label class="learn">
        <input v-model="learn" type="checkbox" />
        <span><strong>Learn from this</strong><br /><span class="muted">General lessons about your voice go to Style lessons, for every later draft</span></span>
      </label>
    </details>

    <div v-if="earlier.length" class="group thread">
      <span class="label">Earlier requests ({{ earlier.length }})</span>
      <p class="muted empty">The AI reads these each time, so a new request doesn't undo an old one.</p>
      <div v-for="entry in earlier" :key="entry.job" class="card entry">
        <div class="meta"><span class="chip">{{ entry.scope === 'rewrite' ? 'Rewrite' : 'Touch-up' }}</span><span class="muted">{{ when(entry.at) }}</span></div>
        <p v-if="entry.request" class="said">{{ entry.request }}</p>
        <p v-for="(note, index) in entry.notes ?? []" :key="index" class="said"><span class="quote">"{{ note.quote }}"</span> {{ note.note }}</p>
        <p v-if="!entry.request && !(entry.notes ?? []).length" class="muted">{{ entry.answers ? 'Your answers to its questions.' : entry.briefChanged ? 'Your changes to the brief.' : 'Nothing new from you.' }}</p>
        <ul v-if="(entry.changes ?? []).length">
          <li v-for="change in entry.changes" :key="change">{{ change }}</li>
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.revise {
  padding: 18px 20px 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.label {
  display: block;
  font-size: 13px;
  font-weight: 700;
  color: var(--secondary);
  margin-bottom: 6px;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.group .label {
  margin-bottom: 0;
}

.empty {
  margin: 0;
  font-size: 14px;
}

.scope {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.scope label {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  font-size: 14px;
  cursor: pointer;
}

.scope label.on {
  border-color: var(--pink);
  background: rgba(242, 160, 214, 0.06);
}

.scope input,
.learn input {
  width: 20px;
  height: 20px;
  margin-top: 1px;
  accent-color: var(--pink);
  flex: none;
}

.scope strong,
.learn strong {
  color: var(--text);
}

.note,
.ask,
.entry {
  padding: 10px 12px;
  background: var(--ground);
  font-size: 14px;
}

.note {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.note > div {
  flex: 1;
  min-width: 0;
}

.ask {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ask label {
  color: var(--text);
  font-weight: 700;
}

.quote {
  color: var(--muted);
  font-style: italic;
}

.note .quote {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--pink);
  color: var(--ground);
  font-size: 12px;
  font-weight: 700;
  flex: none;
}

.close {
  display: inline-flex;
  border: 0;
  background: none;
  color: var(--muted);
  cursor: pointer;
  padding: 6px;
}

.link {
  align-self: flex-start;
  border: 0;
  background: none;
  padding: 4px 0;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  color: var(--secondary);
  cursor: pointer;
}

.link:hover:not(:disabled) {
  color: var(--text);
  text-decoration: underline;
}

.left {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: baseline;
  font-size: 14px;
}

.advanced {
  border-top: 1px solid var(--line);
  padding-top: 10px;
}

.advanced summary {
  min-height: 36px;
  display: flex;
  align-items: center;
  color: var(--secondary);
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
}

.advanced[open] {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.learn {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  font-size: 14px;
  cursor: pointer;
}

.thread {
  border-top: 1px solid var(--line);
  padding-top: 14px;
}

.entry {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.entry p,
.entry ul {
  margin: 0;
}

.entry ul {
  padding-left: 18px;
  color: var(--secondary);
}

.said {
  color: var(--text);
  white-space: pre-wrap;
}

.meta {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 13px;
}

.chip {
  color: var(--pink);
  background: rgba(242, 160, 214, 0.12);
}

.bad {
  color: var(--red);
  margin: 0;
}

.go {
  width: 100%;
}
</style>
