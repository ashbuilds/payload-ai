import { createAnthropic } from '@ai-sdk/anthropic'
import { generateText } from 'ai'

import type { PluginConfigProviders } from '../../types.js'

import { PLUGIN_DEFAULT_ANTHROPIC_MODEL } from '../../defaults.js'
import { isAnthropicEndpoint } from '../models/anthropic/textModel.js'
import { createOpenAIProvider } from '../models/openai/openai.js'
import {
  getDefaultOpenAITextModel,
  getOpenAITextModelParameters,
} from '../models/openai/textModel.js'
import { resolveProviderConfig } from '../providers/resolveProviderConfig.js'

export const systemGenerate = async (
  data: { prompt: string; system: string },
  generateTextFn?: (prompt: string, system: string) => Promise<string>,
  providers?: PluginConfigProviders,
) => {
  const { prompt, system } = data

  if (generateTextFn) {
    return generateTextFn(prompt, system)
  }

  let model = null
  let openAIOptions: ReturnType<typeof getOpenAITextModelParameters> | undefined
  const resolvedProviders = resolveProviderConfig(providers)

  if (resolvedProviders.openai.apiKey) {
    const modelId = getDefaultOpenAITextModel(resolvedProviders.openai.baseURL)
    model = createOpenAIProvider(resolvedProviders.openai)(modelId)
    openAIOptions = getOpenAITextModelParameters(modelId, resolvedProviders.openai.baseURL)
  } else if (resolvedProviders.anthropic.apiKey || resolvedProviders.anthropic.authToken) {
    model = createAnthropic({
      apiKey: resolvedProviders.anthropic.apiKey,
      authToken: resolvedProviders.anthropic.authToken,
      baseURL: resolvedProviders.anthropic.baseURL,
      headers: resolvedProviders.anthropic.headers,
    })(
      isAnthropicEndpoint(resolvedProviders.anthropic.baseURL)
        ? PLUGIN_DEFAULT_ANTHROPIC_MODEL
        : 'claude-3-5-sonnet-latest',
    )
  } else {
    throw new Error('- AI Plugin: Please check your provider config or environment variables!')
  }

  const { text } = await generateText({
    model,
    prompt,
    system,
    ...(openAIOptions ? { providerOptions: { openai: openAIOptions } } : {}),
  })

  return text
}
