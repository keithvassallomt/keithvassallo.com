// What a run has used so far, whichever provider each request went to (openai.mjs and
// anthropic.mjs both add to it), and the models' own summaries of their reasoning.

/** Running totals for the run summary, and each request's tokens for pricing it. */
export const usage = { requests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, webSearches: 0, images: 0, calls: [] };

/** The model's reasoning summaries, filed under whichever stage the caller says it is in. */
export const trace = { stage: 'other', summaries: {} };

/**
 * Adds one request to the totals. `input` counts every input token, cached or not; `cached`
 * is the part read from the cache and `cacheWrite` the part written to it, which some
 * providers charge more for.
 */
export function record({ model, input = 0, cached = 0, cacheWrite = 0, output = 0, webSearches = 0, summaries = [] }) {
  usage.requests += 1;
  usage.inputTokens += input;
  usage.cachedTokens += cached;
  usage.outputTokens += output;
  usage.webSearches += webSearches;
  usage.calls.push({ model, input, cached, cacheWrite, output });
  const said = summaries.map((text) => text?.trim()).filter(Boolean);
  if (said.length) (trace.summaries[trace.stage] ??= []).push(...said);
}

/** The models a run used, in the order it first used them. */
export const modelsUsed = () => [...new Set(usage.calls.map((call) => call.model))];
