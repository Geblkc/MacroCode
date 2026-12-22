import { createOpenAICompatibleProvider } from './openaiCompatible';

/** Abacus.AI (RouteLLM) — OpenAI uyumlu yönlendirici uç. */
export const ABACUS_BASE_URL = 'https://routellm.abacus.ai/v1';

export const abacusProvider = createOpenAICompatibleProvider({
  name: 'abacus',
  baseUrl: ABACUS_BASE_URL,
  mapModel: (model) => model.replace(/^abacus\//, ''),
  models: [
    {
      id: 'abacus/route-llm',
      name: 'Abacus RouteLLM',
      provider: 'abacus',
      contextWindow: 200000,
      supportsVision: false,
      maxOutput: 16384,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
    {
      id: 'abacus/gpt-5.5',
      name: 'GPT-5.5 (Abacus)',
      provider: 'abacus',
      contextWindow: 400000,
      supportsVision: true,
      maxOutput: 128000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'abacus/claude-sonnet-5',
      name: 'Claude Sonnet 5 (Abacus)',
      provider: 'abacus',
      contextWindow: 200000,
      supportsVision: true,
      maxOutput: 64000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
  ],
});
