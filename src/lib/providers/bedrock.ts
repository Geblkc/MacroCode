import { createOpenAICompatibleProvider } from './openaiCompatible';

/**
 * Amazon Bedrock — OpenAI uyumlu `bedrock-runtime` ucu (API anahtarı ile).
 *
 * Bölge, "Özel taban URL" alanıyla değiştirilir:
 *   https://bedrock-runtime.<bölge>.amazonaws.com/openai/v1
 *
 * Model kimlikleri Bedrock biçimindedir (`us.anthropic.…-v1:0` gibi) ve
 * bölgeye göre değişir; `/models` keşfi her bölgede güvenilir olmadığından
 * çekirdek liste statiktir, canlı keşif varsa tercih edilir.
 */
export const BEDROCK_BASE_URL = 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1';

export const bedrockProvider = createOpenAICompatibleProvider({
  name: 'bedrock',
  baseUrl: BEDROCK_BASE_URL,
  mapModel: (model) => model.replace(/^bedrock\//, ''),
  models: [
    {
      id: 'bedrock/us.anthropic.claude-sonnet-5-v1:0',
      name: 'Claude Sonnet 5 (Bedrock)',
      provider: 'bedrock',
      contextWindow: 200000,
      supportsVision: true,
      maxOutput: 64000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'bedrock/us.anthropic.claude-haiku-5-v1:0',
      name: 'Claude Haiku 5 (Bedrock)',
      provider: 'bedrock',
      contextWindow: 200000,
      supportsVision: true,
      maxOutput: 32000,
      capabilities: { tools: true, vision: true, reasoning: true },
    },
    {
      id: 'bedrock/us.meta.llama4-maverick-17b-instruct-v1:0',
      name: 'Llama 4 Maverick (Bedrock)',
      provider: 'bedrock',
      contextWindow: 131072,
      supportsVision: true,
      maxOutput: 16384,
      capabilities: { tools: true, vision: true, reasoning: false },
    },
    {
      id: 'bedrock/us.deepseek.r1-v3:0',
      name: 'DeepSeek R1 (Bedrock)',
      provider: 'bedrock',
      contextWindow: 131072,
      supportsVision: false,
      maxOutput: 16384,
      capabilities: { tools: true, vision: false, reasoning: true },
    },
    {
      id: 'bedrock/us.amazon.nova-pro-v1:0',
      name: 'Amazon Nova Pro',
      provider: 'bedrock',
      contextWindow: 300000,
      supportsVision: true,
      maxOutput: 16384,
      capabilities: { tools: true, vision: true, reasoning: false },
    },
  ],
});
