// A small client for Claude, through Anthropic's SDK. Like the OpenAI client it keeps nothing
// between requests: the caller holds the conversation and sends it whole each turn. Anthropic
// keeps API requests for 30 days by default, which the current models require.

import Anthropic from '@anthropic-ai/sdk';
import { record } from './tally.mjs';

const TIMEOUT_MS = 15 * 60_000;
// Lets the API hand a request a safety classifier declined to another Claude model, rather
// than failing the run
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

let client = null;
// Made on first use, so a run that never calls Claude needs no key. The SDK reads
// ANTHROPIC_API_KEY itself and retries rate limits, server errors and dropped connections.
const anthropic = () => (client ??= new Anthropic({ timeout: TIMEOUT_MS, maxRetries: 3 }));

/**
 * One request. Streams, since a long reply would otherwise outlast the HTTP timeout, and
 * returns the finished message. `fallbacks` is for requests without tools: a turn another
 * model finished can't be replayed with its tool calls.
 */
export async function message({ model, effort, system, messages, tools = [], maxOutput = 64_000, fallbacks = false }) {
  const body = {
    model,
    max_tokens: maxOutput,
    system,
    messages,
    // Each turn resends the conversation so far, so everything before the newest message is
    // billed at the cached rate
    cache_control: { type: 'ephemeral' },
    // Summaries of the model's reasoning, for the admin's AI notes
    thinking: { type: 'adaptive', display: 'summarized' },
    output_config: { effort },
    ...(tools.length ? { tools } : {}),
  };
  for (let attempt = 1; ; attempt++) {
    const stream = fallbacks
      ? anthropic().beta.messages.stream({ ...body, betas: [FALLBACK_BETA], fallbacks: 'default' })
      : anthropic().messages.stream(body);
    const response = await stream.finalMessage();
    const used = response.usage ?? {};
    const cached = used.cache_read_input_tokens ?? 0;
    const cacheWrite = used.cache_creation_input_tokens ?? 0;
    record({
      model,
      input: (used.input_tokens ?? 0) + cached + cacheWrite,
      cached,
      cacheWrite,
      output: used.output_tokens ?? 0,
      webSearches: used.server_tool_use?.web_search_requests ?? 0,
      summaries: response.content.filter((block) => block.type === 'thinking').map((block) => block.thinking),
    });
    if (response.stop_reason === 'refusal') {
      const category = response.stop_details?.category;
      throw new Error(`Claude declined to answer${category ? ` (${category})` : ''}. Another model may take it.`);
    }
    if (response.stop_reason === 'max_tokens') throw new Error('Claude ran out of output before it finished');
    // A tool call that never matched its schema: nothing in the reply may be used, and asking
    // again usually works
    if (response.stop_reason === 'schema_enforcement_failed') {
      if (attempt < 3) continue;
      throw new Error("Claude couldn't fit its answer to the tool's schema after three tries");
    }
    return response;
  }
}
