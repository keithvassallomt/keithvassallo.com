// One way to talk to a model, whichever provider it belongs to, so each stage of a job can
// run on the model that suits it (scripts/blog-admin/ai-job.mjs). A model whose name starts
// "claude-" goes to Anthropic; anything else goes to OpenAI.
//
// A chat holds one conversation. Tools are given in OpenAI's function shape, which is what
// github.mjs and prompts.mjs write: { type: 'function', name, description, parameters }.

import { message } from './anthropic.mjs';
import { outputText, respond } from './openai.mjs';

export const providerOf = (model) => (model.startsWith('claude-') ? 'anthropic' : 'openai');

const OPENAI_HELPER = 'gpt-6.1-sol';

/**
 * The model for each stage. The writer is Keith's choice (the job's model, set in the admin).
 * The others are fixed here: a cheap model pitches, a middle one researches and checks facts,
 * and the bus test goes to a model other than the writer, so it isn't marking its own work.
 * Without an Anthropic key everything stays on OpenAI.
 */
export function stageModels(writer, env = process.env) {
  const claude = !!env.ANTHROPIC_API_KEY;
  if (providerOf(writer) === 'anthropic' && !claude) throw new Error(`${writer} needs ANTHROPIC_API_KEY, which is not set`);
  const openai = providerOf(writer) === 'openai' ? writer : OPENAI_HELPER;
  const middle = claude ? 'claude-sonnet-5-6' : openai;
  const judge = middle === writer ? (claude ? 'claude-opus-5-6' : openai) : middle;
  return {
    write: writer,
    pitch: env.BLOG_PITCH_MODEL || (claude ? 'claude-haiku-5-5' : openai),
    research: env.BLOG_RESEARCH_MODEL || middle,
    check: env.BLOG_CHECK_MODEL || middle,
    judge: env.BLOG_JUDGE_MODEL || judge,
    small: claude ? 'claude-haiku-5-5' : openai,
  };
}

/**
 * @param {{ model: string, effort?: string, system: string, tools?: object[], webSearch?: number, maxOutput?: number }} options
 *   `webSearch` adds the provider's own web search, which runs on its side: the most searches
 *   a turn may make, where the provider can hold it to that, or 0 for none.
 *   `maxOutput` is the most tokens a reply may run to, thinking included. Leave it at the
 *   default unless a stage needs more: a reply that hits it fails, and a tight one saves nothing.
 * @returns {{ send: Function, results: Function }} Both resolve to `{ text, calls }`, where
 *   each call is `{ id, name, args }`. `send(text)` adds Keith's side of the conversation.
 *   `results([{ id, output }])` answers the calls of the last turn. Either takes `mustCall`,
 *   the name of a tool the model now has to call.
 */
export function createChat(options) {
  return providerOf(options.model) === 'anthropic' ? anthropicChat(options) : openaiChat(options);
}

function openaiChat({ model, effort = 'high', system, tools = [], webSearch = 0, maxOutput = 64_000 }) {
  const input = [];
  const offered = [...tools, ...(webSearch ? [{ type: 'web_search' }] : [])];
  async function turn(mustCall) {
    const response = await respond({
      model,
      reasoning: { effort },
      instructions: system,
      input,
      ...(offered.length ? { tools: offered, tool_choice: mustCall ? { type: 'function', name: mustCall } : 'auto' } : {}),
      max_output_tokens: maxOutput,
    });
    input.push(...response.output);
    const calls = response.output
      .filter((item) => item.type === 'function_call')
      .map((call) => ({ id: call.call_id, name: call.name, args: JSON.parse(call.arguments) }));
    return { text: outputText(response), calls };
  }
  return {
    send(content, { mustCall } = {}) {
      input.push({ role: 'user', content });
      return turn(mustCall);
    },
    results(outputs, { mustCall } = {}) {
      for (const { id, output } of outputs) input.push({ type: 'function_call_output', call_id: id, output });
      return turn(mustCall);
    },
  };
}

// Claude's own search and page fetch, which run on Anthropic's side, each held to a number of uses
const claudeWeb = (uses) => [
  { type: 'web_search_20260318', name: 'web_search', max_uses: uses },
  { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: uses },
];
const MAX_RESUMES = 5;

function anthropicChat({ model, effort = 'high', system, tools = [], webSearch = 0, maxOutput = 64_000 }) {
  const messages = [];
  const offered = [
    ...tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters, strict: true })),
    ...(webSearch ? claudeWeb(webSearch) : []),
  ];
  // Haiku has no fallback model to hand a declined request to
  const fallbacks = !offered.length && !model.startsWith('claude-haiku');
  async function turn() {
    let response;
    for (let resumes = 0; ; resumes++) {
      response = await message({ model, effort, system, messages, tools: offered, maxOutput, fallbacks });
      // The whole reply goes back unchanged, reasoning included, or the next request is refused.
      // The exception is a reply another model finished: only its text can be replayed.
      const fellBack = response.content.some((block) => block.type === 'fallback');
      messages.push({ role: 'assistant', content: fellBack ? response.content.filter((block) => block.type === 'text') : response.content });
      // A long run of searches pauses the turn; sending the conversation back resumes it
      if (response.stop_reason !== 'pause_turn') break;
      if (resumes >= MAX_RESUMES) throw new Error(`Claude's turn was still paused after ${MAX_RESUMES} resumes`);
    }
    const calls =
      response.stop_reason === 'tool_use'
        ? response.content.filter((block) => block.type === 'tool_use').map((block) => ({ id: block.id, name: block.name, args: block.input }))
        : [];
    return { text: response.content.filter((block) => block.type === 'text').map((block) => block.text).join(''), calls };
  }
  return {
    // These models can't be forced to call a tool, so they are told to instead
    send(content, { mustCall } = {}) {
      messages.push({ role: 'user', content: mustCall ? `${content}\n\nCall ${mustCall} now.` : content });
      return turn();
    },
    results(outputs, { mustCall } = {}) {
      const blocks = outputs.map(({ id, output }) => ({ type: 'tool_result', tool_use_id: id, content: output }));
      // Said inside the last result: a message that answers tool calls may hold nothing else
      if (mustCall && blocks.length) blocks.at(-1).content += `\n\n[That was your last tool call. Call ${mustCall} now.]`;
      messages.push({ role: 'user', content: blocks });
      return turn();
    },
  };
}

/**
 * Lets a model use tools until it calls `submit`, then returns that call's arguments. `run`
 * carries out any other call and returns its result as text. Past `maxToolCalls` the model
 * has to submit, and with `mustSubmit` it has to from the start (a stage with nothing to look
 * up). `accept` may turn a submission down by returning what is wrong with it, which goes
 * back to the model to fix. Null if it never submits.
 */
export async function untilSubmitted({ chat, content, submit, run = null, maxToolCalls = 0, mustSubmit = false, accept = null, maxRounds = 30 }) {
  let toolCalls = 0;
  let reply = await chat.send(content, mustSubmit ? { mustCall: submit } : {});
  for (let round = 1; round <= maxRounds; round++) {
    const submitted = reply.calls.find((call) => call.name === submit);
    if (submitted) {
      const wrong = accept?.(submitted.args);
      if (!wrong) return submitted.args;
      console.log(`  ${submit} sent back: ${wrong.split('\n')[0]}`);
      // Every call of the turn needs an answer, not only the one being sent back
      const answers = reply.calls.map((call) => ({ id: call.id, output: call === submitted ? wrong : 'Not run. Submit again first.' }));
      reply = await chat.results(answers, { mustCall: submit });
      continue;
    }
    if (!reply.calls.length) {
      reply = await chat.send('You have not submitted yet.', { mustCall: submit });
      continue;
    }
    const outputs = [];
    for (const call of reply.calls) {
      toolCalls += 1;
      console.log(`  ${call.name} ${JSON.stringify(call.args)}`);
      outputs.push({ id: call.id, output: run ? await run(call.name, call.args) : JSON.stringify({ error: `Unknown tool ${call.name}` }) });
    }
    reply = await chat.results(outputs, toolCalls >= maxToolCalls ? { mustCall: submit } : {});
  }
  return null;
}
