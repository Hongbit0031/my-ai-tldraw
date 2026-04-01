import type { AICapability, AIProvider, ProviderModelOption } from '../../types';

export const PROVIDER_EXTRA_FIELDS: Partial<
  Record<AIProvider, Partial<Record<AICapability, string[]>>>
> = {
  google: {
    video: ['projectId'],
  },
};

export const PROVIDER_DEFAULT_BASE_URL: Partial<
  Record<AIProvider, Partial<Record<AICapability, string>>>
> = {
  openai: {
    image: 'https://api.openai.com/v1',
    video: 'https://api.openai.com/v1',
    text: 'https://api.openai.com/v1',
    agent: 'https://api.openai.com/v1',
  },
  anthropic: {
    text: 'https://api.anthropic.com/v1',
    agent: 'https://api.anthropic.com/v1',
  },
  google: {
    image: 'https://generativelanguage.googleapis.com/v1beta/models',
    video: 'https://vertexai.googleapis.com/v1',
    text: 'https://generativelanguage.googleapis.com/v1beta/models',
    agent: 'https://generativelanguage.googleapis.com/v1beta/models',
  },
  stability: {
    image: 'https://api.stability.ai/v1',
  },
  qwen: {
    text: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    image: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    agent: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  },
  banana: {
    video: 'https://api.banana.dev/v2',
    image: 'https://api.banana.dev/v2',
  },
  custom: {
    text: '',
    image: '',
    video: '',
    agent: '',
  },
};

export const PROVIDER_RECOMMENDED_MODELS: Partial<
  Record<AIProvider, Partial<Record<AICapability, ProviderModelOption[]>>>
> = {
  google: {
    image: [
      { id: 'gemini-3.1-flash-image-preview', name: 'Gemini 3.1 Flash (Image Preview)' },
      { id: 'gemini-3-pro-image-preview', name: 'Gemini 3 Pro (Image Preview)' },
      { id: 'gemini-2.5-flash-image-preview', name: 'Gemini 2.5 Flash (Image Preview)' },
      { id: 'imagen-4.0-generate-001', name: 'Imagen 4' },
    ],
    video: [
      { id: 'veo-2', name: 'Veo 2' },
      { id: 'veo-3', name: 'Veo 3' },
    ],
  },
  openai: {
    image: [
      { id: 'dall-e-3', name: 'DALL·E 3' },
      { id: 'gpt-image-1', name: 'GPT Image 1' },
    ],
    video: [
      { id: 'sora-1', name: 'Sora 1' },
      { id: 'sora-2', name: 'Sora 2' },
    ],
  },
  stability: {
    image: [{ id: 'sdxl', name: 'SDXL' }],
  },
  banana: {
    video: [
      { id: 'flux-video', name: 'Flux Video' },
      { id: 'banana-default', name: 'Banana Default' },
    ],
  },
};

export function getDefaultBaseUrl(provider: AIProvider, capability: AICapability): string {
  return (
    PROVIDER_DEFAULT_BASE_URL[provider]?.[capability] ??
    PROVIDER_DEFAULT_BASE_URL[provider]?.image ??
    ''
  );
}

export function getRecommendedModels(provider: AIProvider, capability: AICapability): ProviderModelOption[] {
  return PROVIDER_RECOMMENDED_MODELS[provider]?.[capability] ?? [];
}

export function getExtraFields(provider: AIProvider, capability: AICapability): string[] {
  return PROVIDER_EXTRA_FIELDS[provider]?.[capability] ?? [];
}

