export type ProviderId =
  'anthropic' | 'openai' | 'gemini' | 'openrouter' | 'deepseek' | 'xai' | 'ollama';

export interface ModelInfo {
  id: string;
  name: string;
  /** Kısa yetenek etiketi (UI rozeti). */
  tag?: string;
}

export interface ProviderDef {
  id: ProviderId;
  label: string;
  baseUrl: string;
  needsKey: boolean;
  keyPlaceholder: string;
  keyUrl?: string;
  models: ModelInfo[];
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  provider?: ProviderId;
  model?: string;
  reasoning?: string;
  error?: string;
  /** Duraklatıldı / yarıda kaldı işareti. */
  aborted?: boolean;
}

export interface Session {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  provider: ProviderId;
  model: string;
  systemPrompt: string;
  messages: Message[];
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface StreamRequest {
  provider: ProviderId;
  apiKey: string;
  model: string;
  baseUrl: string;
  systemPrompt: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  onDelta: (text: string) => void;
  onReasoning?: (text: string) => void;
}

export interface StreamResult {
  content: string;
  reasoning: string;
  usage?: { input?: number; output?: number };
}

export class ProviderError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
  }
}
