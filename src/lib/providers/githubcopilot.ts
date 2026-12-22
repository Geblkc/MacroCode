import { createOpenAICompatibleProvider } from './openaiCompatible';

/**
 * GitHub Copilot — OpenAI uyumlu Copilot API.
 *
 * Kimlik doğrulama: kullanıcının Copilot API tokenı (kişisel erişim tokenı /
 * oturum tokenı). Copilot uç noktası CSP `connect-src` dışındadır → `fetchFor`
 * otomatik olarak Rust `proxy_fetch` üzerinden gider.
 *
 * Zorunlu entegrasyon başlıkları: `Editor-Version` ve `Copilot-Integration-Id`.
 * Bunlar olmadan uç 403 döner.
 */
export const GITHUB_COPILOT_BASE_URL = 'https://api.githubcopilot.com';

export const githubCopilotProvider = createOpenAICompatibleProvider({
  name: 'githubcopilot',
  baseUrl: GITHUB_COPILOT_BASE_URL,
  mapModel: (model) => model.replace(/^githubcopilot\//, ''),
  extraHeaders: () => ({
    'Editor-Version': 'vscode/1.100.0',
    'Copilot-Integration-Id': 'vscode-chat',
    'User-Agent': 'GitHubCopilotChat/0.26.0',
  }),
  models: [
    {
      id: 'githubcopilot/gpt-5.3-codex',
      name: 'GPT-5.3 Codex (Copilot)',
      provider: 'githubcopilot',
      contextWindow: 400000,
      supportsVision: true,
      maxOutput: 128000,
      capabilities: { tools: true, vision: true, reasoning: true },
      reasoningOptions: [{ type: 'effort', values: ['low', 'medium', 'high'] }],
    },
    {
      id: 'githubcopilot/claude-sonnet-5',
      name: 'Claude Sonnet 5 (Copilot)',
      provider: 'githubcopilot',
      contextWindow: 200000,
      supportsVision: true,
      maxOutput: 64000,
      capabilities: { tools: true, vision: true, reasoning: true },
      reasoningOptions: [{ type: 'toggle' }],
    },
    {
      id: 'githubcopilot/gemini-3.8-flash',
      name: 'Gemini 3.8 Flash (Copilot)',
      provider: 'githubcopilot',
      contextWindow: 1000000,
      supportsVision: true,
      maxOutput: 65536,
      capabilities: { tools: true, vision: true, reasoning: true },
      reasoningOptions: [{ type: 'effort', values: ['low', 'medium', 'high'] }],
    },
    {
      id: 'githubcopilot/gpt-5.5',
      name: 'GPT-5.5 (Copilot)',
      provider: 'githubcopilot',
      contextWindow: 400000,
      supportsVision: true,
      maxOutput: 128000,
      capabilities: { tools: true, vision: true, reasoning: true },
      reasoningOptions: [{ type: 'effort', values: ['low', 'medium', 'high'] }],
    },
  ],
});
