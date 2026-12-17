import { tokens } from './context.mjs'

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : undefined

function callCost(calls) {
  let total = 0
  for (const call of calls || []) total += tokens(call.name) + tokens(JSON.stringify(call.arguments))
  return total
}

// Use the same text, message and image estimates as context.mjs. The model
// sees the history on each inference, including the preceding tool exchanges.
// Never tokenize raw image bytes, provider credentials or opaque signatures.
function promptCost({ messages, tools }) {
  let total = 32 + (tools?.length ? tokens(JSON.stringify(tools)) : 0)
  for (const m of messages) {
    total += 9 + tokens(m.content || '') + 800 * (m.images?.length || 0) + callCost(m.toolCalls)
  }
  return total
}

// One tracker per inference. Usage values are cumulative snapshots, even
// when a provider splits input and output across different SSE events.
export function usageTracker(opts) {
  const protocol = opts.provider.protocol
  let total, input, output, reasoning, calls
  let cacheRead = 0, cacheWrite = 0, toolPrompt = 0
  let thought = '', thoughtCost = 0
  return {
    feed(packet) {
      const u = packet.response?.usage ?? packet.message?.usage ?? packet.usage ?? packet.usageMetadata
      if (!u) return
      total = count(u.total_tokens) ?? count(u.totalTokenCount) ?? total
      input = count(u.prompt_tokens) ?? count(u.input_tokens) ?? count(u.promptTokenCount) ?? input
      output = count(u.completion_tokens) ?? count(u.output_tokens) ?? count(u.candidatesTokenCount) ?? output
      if (protocol === 'anthropic') {
        // Claude reports the uncached input and the two cache components separately.
        cacheRead = count(u.cache_read_input_tokens) ?? cacheRead
        cacheWrite = count(u.cache_creation_input_tokens) ?? cacheWrite
      }
      if (protocol === 'gemini') {
        toolPrompt = count(u.toolUsePromptTokenCount) ?? toolPrompt
        reasoning = count(u.thoughtsTokenCount) ?? reasoning
      } else {
        // Other providers already include reasoning in the output count.
        reasoning = count(u.completion_tokens_details?.reasoning_tokens) ??
          count(u.output_tokens_details?.reasoning_tokens) ?? reasoning
      }
    },
    // Only visible thought deltas pass through here. Round once per block,
    // not per SSE chunk, and never persist this buffer.
    thought(delta) {
      thought += delta
      if (thought.length >= 4096) {
        thoughtCost += tokens(thought)
        thought = ''
      }
    },
    tools(batch) { calls = batch },
    finish(answer) {
      if (total) return total
      const sent = input == null ? promptCost(opts) : input + cacheRead + cacheWrite + toolPrompt
      const generated = output ?? (tokens(answer) + callCost(calls))
      const extra = output == null || protocol === 'gemini' ? reasoning ?? (thoughtCost + tokens(thought)) : 0
      const result = sent + generated + extra
      return count(result) || promptCost(opts) + tokens(answer) + callCost(calls) + thoughtCost + tokens(thought)
    }
  }
}
