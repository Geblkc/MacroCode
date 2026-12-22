import { createOpenAICompatibleProvider } from './openaiCompatible';

/** Alibaba DashScope (Qwen) — OpenAI uyumlu uluslararası uç. */
export const ALIBABA_BASE_URL = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';

export const alibabaProvider = createOpenAICompatibleProvider({
  name: 'alibaba',
  baseUrl: ALIBABA_BASE_URL,
  mapModel: (model) => model.replace(/^alibaba\//, ''),
  models: [
    {
      id: 'alibaba/qwen3.8-max',
      name: 'Qwen 3.8 Max',
      provider: 'alibaba',
      contextWindow: 262144,
      supportsVision: true,
      maxOutput: 65536,
      capabilities: { tools: true, vision: true, reasoning: true },
      reasoningOptions: [{ type: 'toggle' }],
    },
    {
      id: 'alibaba/qwen3.8-plus',
      name: 'Qwen 3.8 Plus',
      provider: 'alibaba',
      contextWindow: 131072,
      supportsVision: true,
      maxOutput: 32768,
      capabilities: { tools: true, vision: true, reasoning: true },
      reasoningOptions: [{ type: 'toggle' }],
    },
    {
      id: 'alibaba/qwen3-coder-plus',
      name: 'Qwen3 Coder Plus',
      provider: 'alibaba',
      contextWindow: 1048576,
      supportsVision: false,
      maxOutput: 65536,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
  ],
});
