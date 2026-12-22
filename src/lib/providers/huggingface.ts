import { createOpenAICompatibleProvider } from './openaiCompatible';

/** Hugging Face Inference Providers (router) — OpenAI uyumlu uç. */
export const HUGGINGFACE_BASE_URL = 'https://router.huggingface.co/v1';

export const huggingfaceProvider = createOpenAICompatibleProvider({
  name: 'huggingface',
  baseUrl: HUGGINGFACE_BASE_URL,
  mapModel: (model) => model.replace(/^huggingface\//, ''),
  models: [
    {
      id: 'huggingface/meta-llama/Llama-4-Maverick-17B-128E-Instruct',
      name: 'Llama 4 Maverick (HF)',
      provider: 'huggingface',
      contextWindow: 131072,
      supportsVision: true,
      maxOutput: 16384,
      capabilities: { tools: true, vision: true, reasoning: false },
    },
    {
      id: 'huggingface/deepseek-ai/DeepSeek-V4-Pro',
      name: 'DeepSeek V4 Pro (HF)',
      provider: 'huggingface',
      contextWindow: 262144,
      supportsVision: false,
      maxOutput: 65536,
      capabilities: { tools: true, vision: false, reasoning: true },
    },
    {
      id: 'huggingface/Qwen/Qwen3.8-Max',
      name: 'Qwen 3.8 Max (HF)',
      provider: 'huggingface',
      contextWindow: 262144,
      supportsVision: true,
      maxOutput: 65536,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'huggingface/mistralai/Mistral-Large-3',
      name: 'Mistral Large 3 (HF)',
      provider: 'huggingface',
      contextWindow: 131072,
      supportsVision: false,
      maxOutput: 32768,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
  ],
});
