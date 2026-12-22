import { createOpenAICompatibleProvider } from './openaiCompatible';

/**
 * Cloudflare AI Gateway — OpenAI uyumlu `/compat` ucu.
 *
 * URL kullanıcıya özeldir:
 *   https://gateway.ai.cloudflare.com/v1/{account_id}/{gateway_name}/compat
 *
 * Bu yüzden varsayılan taban URL bir şablondur ve kullanıcının Ayarlar →
 * "Özel taban URL" alanını doldurması beklenir (boşsa istek anlamsız bir
 * uca gider ve 404 döner).
 */
export const CLOUDFLARE_BASE_URL = 'https://gateway.ai.cloudflare.com/v1';

export const cloudflareProvider = createOpenAICompatibleProvider({
  name: 'cloudflare',
  baseUrl: CLOUDFLARE_BASE_URL,
  mapModel: (model) => model.replace(/^cloudflare\//, ''),
  models: [
    {
      id: 'cloudflare/anthropic/claude-sonnet-5',
      name: 'Claude Sonnet 5 (AI Gateway)',
      provider: 'cloudflare',
      contextWindow: 200000,
      supportsVision: true,
      maxOutput: 64000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'cloudflare/openai/gpt-5.5',
      name: 'GPT-5.5 (AI Gateway)',
      provider: 'cloudflare',
      contextWindow: 400000,
      supportsVision: true,
      maxOutput: 128000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'cloudflare/google-ai-studio/gemini-3.8-flash',
      name: 'Gemini 3.8 Flash (AI Gateway)',
      provider: 'cloudflare',
      contextWindow: 1000000,
      supportsVision: true,
      maxOutput: 65536,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'cloudflare/workers-ai/@cf/meta/llama-4-scout-17b-16e-instruct',
      name: 'Llama 4 Scout (Workers AI)',
      provider: 'cloudflare',
      contextWindow: 131072,
      supportsVision: false,
      maxOutput: 16384,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
  ],
});
