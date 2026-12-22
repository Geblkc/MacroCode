import { createOpenAICompatibleProvider } from './openaiCompatible';

/** Command Code — OpenAI uyumlu uç (varsayılan; gerekirse "Özel taban URL" ile ezilir). */
export const COMMANDCODE_BASE_URL = 'https://api.commandcode.ai/v1';

export const commandcodeProvider = createOpenAICompatibleProvider({
  name: 'commandcode',
  baseUrl: COMMANDCODE_BASE_URL,
  mapModel: (model) => model.replace(/^commandcode\//, ''),
  models: [
    {
      id: 'commandcode/command-code',
      name: 'Command Code',
      provider: 'commandcode',
      contextWindow: 200000,
      supportsVision: false,
      maxOutput: 32768,
      capabilities: { tools: true, vision: false, reasoning: true },
    },
  ],
});
