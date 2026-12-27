import * as process from 'node:process'

import type { PluginConfigProviders } from '../../types.js'

const DEFAULT_GENMAGIC_BASE_URL = 'https://genmagic.co/api/v1'
const DEFAULT_IMAGINEART_BASE_URL = 'https://api.imagine.art/v1'
const DEFAULT_MINIMAX_BASE_URL = 'https://api.minimax.io/v1'
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1'

export type ResolvedProviderConfig = ReturnType<typeof resolveProviderConfig>

export const resolveProviderConfig = (providers: PluginConfigProviders = {}) => {
  const openai = providers.openai ?? {}
  const anthropic = providers.anthropic ?? {}
  const google = providers.google ?? {}
  const imagineArt = providers.imagineArt ?? {}
  const elevenLabs = providers.elevenLabs ?? {}
  const genmagic = providers.genmagic ?? {}
  const minimax = providers.minimax ?? {}

  return {
    anthropic: {
      apiKey: anthropic.apiKey ?? process.env.ANTHROPIC_API_KEY,
      authToken: anthropic.authToken ?? process.env.ANTHROPIC_AUTH_TOKEN,
      baseURL: anthropic.baseURL ?? process.env.ANTHROPIC_BASE_URL,
      headers: anthropic.headers,
      modelDiscovery: anthropic.modelDiscovery,
    },
    elevenLabs: {
      apiKey: elevenLabs.apiKey ?? process.env.ELEVENLABS_API_KEY,
    },
    genmagic: {
      apiKey: genmagic.apiKey ?? process.env.GENMAGIC_API_KEY,
      baseURL: genmagic.baseURL ?? process.env.GENMAGIC_BASE_URL ?? DEFAULT_GENMAGIC_BASE_URL,
      headers: genmagic.headers,
    },
    google: {
      apiKey: google.apiKey ?? process.env.GOOGLE_GENERATIVE_AI_API_KEY,
      baseURL: google.baseURL,
      headers: google.headers,
    },
    imagineArt: {
      apiKey: imagineArt.apiKey ?? process.env.IMAGINE_API_KEY,
      baseURL: imagineArt.baseURL ?? DEFAULT_IMAGINEART_BASE_URL,
      headers: imagineArt.headers,
    },
    minimax: {
      apiKey: minimax.apiKey ?? process.env.MINIMAX_API_KEY,
      baseURL: minimax.baseURL ?? DEFAULT_MINIMAX_BASE_URL,
      headers: minimax.headers,
    },
    openai: {
      apiKey: openai.apiKey ?? process.env.OPENAI_API_KEY,
      baseURL: openai.baseURL ?? process.env.OPENAI_BASE_URL ?? DEFAULT_OPENAI_BASE_URL,
      headers: openai.headers,
      modelDiscovery: openai.modelDiscovery,
      organization: openai.organization ?? openai.orgId ?? process.env.OPENAI_ORG_ID,
      project: openai.project ?? process.env.OPENAI_PROJECT,
    },
  }
}
