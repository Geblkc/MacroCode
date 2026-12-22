import { createOpenAICompatibleProvider } from './openaiCompatible';

/** Mistral AI (La Plateforme) — OpenAI uyumlu `/v1` ucu. */
export const MISTRAL_BASE_URL = 'https://api.mistral.ai/v1';

export const mistralProvider = createOpenAICompatibleProvider({
  name: 'mistral',
  baseUrl: MISTRAL_BASE_URL,
  mapModel: (model) => model.replace(/^mistral\//, ''),
  models: [
    {
      id: 'mistral/mistral-large-3',
      name: 'Mistral Large 3',
      provider: 'mistral',
      contextWindow: 131072,
      supportsVision: false,
      maxOutput: 32768,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
    {
      id: 'mistral/mistral-medium-3.5',
      name: 'Mistral Medium 3.5',
      provider: 'mistral',
      contextWindow: 131072,
      supportsVision: true,
      maxOutput: 32768,
      capabilities: { tools: true, vision: true, reasoning: false },
    },
    {
      id: 'mistral/codestral-latest',
      name: 'Codestral',
      provider: 'mistral',
      contextWindow: 262144,
      supportsVision: false,
      maxOutput: 32768,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
    {
      id: 'mistral/magistral-large-latest',
      name: 'Magistral Large',
      provider: 'mistral',
      contextWindow: 131072,
      supportsVision: false,
      maxOutput: 32768,
      capabilities: { tools: true, vision: false, reasoning: true },
    },
  ],
});
