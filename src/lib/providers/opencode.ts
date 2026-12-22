import { createOpenAICompatibleProvider } from './openaiCompatible';

/**
 * OpenCode Zen — OpenAI uyumlu ajan modeli ucu.
 *
 * `opencode` (Go) gibi ek uçlar "Özel taban URL" alanıyla seçilebilir.
 */
export const OPENCODE_BASE_URL = 'https://opencode.ai/zen/v1';

export const opencodeProvider = createOpenAICompatibleProvider({
  name: 'opencode',
  baseUrl: OPENCODE_BASE_URL,
  mapModel: (model) => model.replace(/^opencode\//, ''),
  models: [
    {
      id: 'opencode/kimi-k2.7-code',
      name: 'Kimi K2.7 Code (OpenCode)',
      provider: 'opencode',
      contextWindow: 262144,
      supportsVision: false,
      maxOutput: 32768,
      capabilities: { tools: true, vision: false, reasoning: true },
    },
    {
      id: 'opencode/qwen3-coder',
      name: 'Qwen3 Coder (OpenCode)',
      provider: 'opencode',
      contextWindow: 262144,
      supportsVision: false,
      maxOutput: 32768,
      capabilities: { tools: true, vision: false, reasoning: false },
    },
    {
      id: 'opencode/claude-sonnet-5',
      name: 'Claude Sonnet 5 (OpenCode)',
      provider: 'opencode',
      contextWindow: 200000,
      supportsVision: true,
      maxOutput: 64000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
  ],
});
