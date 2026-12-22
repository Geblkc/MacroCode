import { createOpenAICompatibleProvider } from './openaiCompatible';

/** Kilo Gateway (Kilo Code) — OpenRouter benzeri OpenAI uyumlu ağ geçidi. */
export const KILOGATEWAY_BASE_URL = 'https://api.kilocode.ai/api/openrouter/v1';

export const kilogatewayProvider = createOpenAICompatibleProvider({
  name: 'kilogateway',
  baseUrl: KILOGATEWAY_BASE_URL,
  mapModel: (model) => model.replace(/^kilogateway\//, ''),
  models: [
    {
      id: 'kilogateway/anthropic/claude-sonnet-5',
      name: 'Claude Sonnet 5 (Kilo)',
      provider: 'kilogateway',
      contextWindow: 200000,
      supportsVision: true,
      maxOutput: 64000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'kilogateway/openai/gpt-5.5',
      name: 'GPT-5.5 (Kilo)',
      provider: 'kilogateway',
      contextWindow: 400000,
      supportsVision: true,
      maxOutput: 128000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'kilogateway/google/gemini-3.8-flash',
      name: 'Gemini 3.8 Flash (Kilo)',
      provider: 'kilogateway',
      contextWindow: 1000000,
      supportsVision: true,
      maxOutput: 65536,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
  ],
});
