import { createOpenAICompatibleProvider } from './openaiCompatible';

/** DeepInfra — OpenAI uyumlu `/v1/openai` ucu. */
export const DEEPINFRA_BASE_URL = 'https://api.deepinfra.com/v1/openai';

export const deepinfraProvider = createOpenAICompatibleProvider({
  name: 'deepinfra',
  baseUrl: DEEPINFRA_BASE_URL,
  mapModel: (model) => model.replace(/^deepinfra\//, ''),
  models: [
    {
      id: 'deepinfra/deepseek-ai/DeepSeek-V4-Pro',
      name: 'DeepSeek V4 Pro (DeepInfra)',
      provider: 'deepinfra',
      contextWindow: 262144,
      supportsVision: false,
      maxOutput: 65536,
      capabilities: { tools: true, vision: false, reasoning: true },
    },
    {
      id: 'deepinfra/meta-llama/Llama-4-Maverick-17B-128E-Instruct',
      name: 'Llama 4 Maverick (DeepInfra)',
      provider: 'deepinfra',
      contextWindow: 131072,
      supportsVision: true,
      maxOutput: 16384,
      capabilities: { tools: true, vision: true, reasoning: false },
    },
    {
      id: 'deepinfra/Qwen/Qwen3.8-Max',
      name: 'Qwen 3.8 Max (DeepInfra)',
      provider: 'deepinfra',
      contextWindow: 262144,
      supportsVision: true,
      maxOutput: 65536,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'deepinfra/mistralai/Mistral-Large-3',
      name: 'Mistral Large 3 (DeepInfra)',
      provider: 'deepinfra',
      contextWindow: 131072,
      supportsVision: false,
      maxOutput: 32768,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
  ],
});
