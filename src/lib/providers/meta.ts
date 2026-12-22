import { createOpenAICompatibleProvider } from './openaiCompatible';

/** Meta Llama API — OpenAI uyumlu `/compat` ucu. */
export const META_BASE_URL = 'https://api.llama.com/compat/v1';

export const metaProvider = createOpenAICompatibleProvider({
  name: 'meta',
  baseUrl: META_BASE_URL,
  mapModel: (model) => model.replace(/^meta\//, ''),
  models: [
    {
      id: 'meta/Llama-4-Maverick-17B-128E-Instruct-FP8',
      name: 'Llama 4 Maverick',
      provider: 'meta',
      contextWindow: 131072,
      supportsVision: true,
      maxOutput: 16384,
      capabilities: { tools: true, vision: true, reasoning: false },
    },
    {
      id: 'meta/Llama-4-Scout-17B-16E-Instruct-FP8',
      name: 'Llama 4 Scout',
      provider: 'meta',
      contextWindow: 131072,
      supportsVision: true,
      maxOutput: 16384,
      capabilities: { tools: true, vision: true, reasoning: false },
    },
    {
      id: 'meta/Llama-3.3-70B-Instruct',
      name: 'Llama 3.3 70B',
      provider: 'meta',
      contextWindow: 131072,
      supportsVision: false,
      maxOutput: 16384,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
  ],
});
