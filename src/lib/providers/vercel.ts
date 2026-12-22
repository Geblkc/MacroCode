import { createOpenAICompatibleProvider } from './openaiCompatible';

/** Vercel AI Gateway — OpenAI uyumlu ağ geçidi. */
export const VERCEL_BASE_URL = 'https://ai-gateway.vercel.sh/v1';

export const vercelProvider = createOpenAICompatibleProvider({
  name: 'vercel',
  baseUrl: VERCEL_BASE_URL,
  mapModel: (model) => model.replace(/^vercel\//, ''),
  models: [
    {
      id: 'vercel/anthropic/claude-sonnet-5',
      name: 'Claude Sonnet 5 (Vercel)',
      provider: 'vercel',
      contextWindow: 200000,
      supportsVision: true,
      maxOutput: 64000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'vercel/openai/gpt-5.5',
      name: 'GPT-5.5 (Vercel)',
      provider: 'vercel',
      contextWindow: 400000,
      supportsVision: true,
      maxOutput: 128000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'vercel/google/gemini-3.8-flash',
      name: 'Gemini 3.8 Flash (Vercel)',
      provider: 'vercel',
      contextWindow: 1000000,
      supportsVision: true,
      maxOutput: 65536,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'vercel/meta/llama-4-maverick',
      name: 'Llama 4 Maverick (Vercel)',
      provider: 'vercel',
      contextWindow: 131072,
      supportsVision: true,
      maxOutput: 16384,
      capabilities: { tools: true, vision: true, reasoning: false },
    },
  ],
});
