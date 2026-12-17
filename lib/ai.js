// The connection to the AI service (Claude, by Anthropic), shared by the AI
// photo check (lib/ai-check.js) and the website chat helper (lib/chat.js).
// Nothing works until ANTHROPIC_API_KEY is set on the server.
const MODEL = 'claude-opus-5-5';

const hasKey = () => Boolean(process.env.ANTHROPIC_API_KEY);
// Each feature can be switched off on its own, e.g. AI_CHAT=off.
const isOn = (flag) => hasKey() && process.env[flag] !== 'off';

let client = null;
function getClient() {
  if (!client) {
    const Anthropic = require('@anthropic-ai/sdk');
    client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
      // The tests point this at a stand-in (tests/run.js); never in production.
      ...(process.env.NODE_ENV === 'test' && process.env.AI_API_BASE ? { baseURL: process.env.AI_API_BASE } : {}),
      timeout: 120 * 1000,
      maxRetries: 2,
    });
  }
  return client;
}

// One request with a JSON answer in the given shape. If the model declines,
// the API tries a fallback model by itself (server-side fallbacks).
// Returns { result, model, usage }; throws with a plain message otherwise.
async function ask({
  system, messages, schema, effort = 'medium', maxTokens = 16000,
}) {
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort, format: { type: 'json_schema', schema } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  });
  if (response.stop_reason === 'refusal') {
    const err = new Error('The AI declined to answer.');
    err.refusal = true;
    throw err;
  }
  if (response.stop_reason === 'max_tokens') throw new Error('The AI answer was cut short. Try again.');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { result: JSON.parse(text), model: response.model || MODEL, usage: response.usage || {} };
}

module.exports = {
  MODEL, hasKey, isOn, getClient, ask,
};
