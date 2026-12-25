import type { JSONSchema } from 'openai/lib/jsonschema'
import type { ImageGenerateParams } from 'openai/resources/images'
import type {
  CollectionConfig,
  CollectionSlug,
  DataFromCollectionSlug,
  Endpoint,
  Field,
  File,
  GlobalConfig,
  GroupField,
  PayloadRequest,
  TypedCollection,
} from 'payload'
import type { CSSProperties, MouseEventHandler } from 'react'

import type { PLUGIN_INSTRUCTIONS_TABLE } from './defaults.js'

export interface PluginConfigAccess {
  /**
   * Control access to AI generation features (generate text, images, audio)
   * @default () => !!req.user (requires authentication)
   */
  generate?: ({ req }: { req: PayloadRequest }) => boolean | Promise<boolean>
  /**
   * Control access to AI settings/configuration
   * @default () => !!req.user (requires authentication)
   */
  settings?: ({ req }: { req: PayloadRequest }) => boolean | Promise<boolean>
}

export interface PluginOptions {
  /**
   * Provide local tags to filter language options from the Translate Menu
   * Check for the available local tags,
   * visit: https://www.npmjs.com/package/locale-codes
   * Example: ["en-US", "zh-SG", "zh-CN", "en"]
   */
  enabledLanguages?: string[]
}

export type PluginConfigMediaUploadFunction = (
  result: { data: Record<any, any>; file: File },
  {
    collection,
    request,
  }: {
    collection: CollectionSlug
    request: PayloadRequest
  },
) => Promise<DataFromCollectionSlug<CollectionSlug>>

/** Input URLs are untrusted. Media documents have already passed Payload read access. */
export type ReferenceImageSource =
  | {
      collection: CollectionSlug
      document: DataFromCollectionSlug<CollectionSlug>
      kind: 'media'
    }
  | { kind: 'url'; url: string }

/**
 * Load reference bytes from storage controlled by your application.
 * Reject unsupported sources, enforce any additional storage permissions, and honor
 * signal/maxBytes while loading. Never fetch an arbitrary source URL or forward caller credentials.
 */
export type ReferenceImageResolver = (args: {
  maxBytes: number
  request: PayloadRequest
  signal: AbortSignal
  source: ReferenceImageSource
}) => Promise<Blob>

type ProviderHeaders = Record<string, string>

export interface AnthropicProviderConfig {
  apiKey?: string
  authToken?: string
  baseURL?: string
  headers?: ProviderHeaders
  /** Discover models on the server. Defaults to true for the official endpoint, false for gateways. */
  modelDiscovery?: boolean
}

export interface ElevenLabsProviderConfig {
  apiKey?: string
}

export interface GoogleProviderConfig {
  apiKey?: string
  baseURL?: string
  headers?: ProviderHeaders
}

export interface ImagineArtProviderConfig {
  apiKey?: string
  baseURL?: string
  headers?: ProviderHeaders
}

export interface MartLLMProviderConfig {
  apiKey?: string
  baseURL?: string
  headers?: ProviderHeaders
  /** Highest price in USD one picture may cost; MartLLM refuses a request that could cost more, before any charge. */
  maxCost?: number
}

export interface MiniMaxProviderConfig {
  apiKey?: string
  baseURL?: string
  headers?: ProviderHeaders
}

export interface OpenAIProviderConfig {
  apiKey?: string
  baseURL?: string
  headers?: ProviderHeaders
  /** Discover models on the server. Defaults to true for the official endpoint, false for gateways. */
  modelDiscovery?: boolean
  organization?: string
  orgId?: string
  project?: string
}

export interface PluginConfigProviders {
  anthropic?: AnthropicProviderConfig
  elevenLabs?: ElevenLabsProviderConfig
  google?: GoogleProviderConfig
  imagineArt?: ImagineArtProviderConfig
  martllm?: MartLLMProviderConfig
  minimax?: MiniMaxProviderConfig
  openai?: OpenAIProviderConfig
}

export interface PluginConfig {
  /**
   * Localization configuration for Instructions collection
   * Automatically populated from Payload config if localization is enabled
   * @internal
   */
  _localization?: {
    defaultLocale?: string
    enabled: boolean
    locales: string[]
  }
  /**
   * Access control configuration for AI features
   * By default, all AI features require authentication
   */
  access?: PluginConfigAccess
  collections: {
    [key: CollectionSlug]: boolean
  }
  debugging?: boolean
  disableSponsorMessage?: boolean
  editorConfig?: { nodes: JSONSchema[] }
  fields?: Field[]
  generatePromptOnInit?: boolean
  generationModels?: ((defaultModels: GenerationModel[]) => GenerationModel[]) | GenerationModel[]
  globals?: {
    [key: GlobalConfig['slug']]: boolean
  }
  interfaceName?: string
  mediaUpload?: PluginConfigMediaUploadFunction
  options?: PluginOptions
  // Override the instructions collection config
  overrideInstructions?: Partial<CollectionConfig>
  promptFields?: PromptField[]
  /**
   * Custom action prompts for AI text generation
   * If not provided, uses default prompts
   * You can access default prompts by importing { defaultPrompts } from '@ai-stack/payloadcms'
   */
  prompts?: ActionPrompt[]
  providers?: PluginConfigProviders
  /** Required for reference images; no network requests are made by default. */
  resolveReferenceImage?: ReferenceImageResolver
  /**
   * Custom seed prompt function for generating field-specific prompts
   * If not provided, uses default seed prompt function
   * You can access default seed prompts by importing { defaultSeedPrompts } from '@ai-stack/payloadcms'
   */
  seedPrompts?: SeedPromptFunction
  uploadCollectionSlug?: CollectionSlug
}

export interface GenerationModel {
  fields: string[]
  generateText?: (prompt: string, system: string) => Promise<string>
  handler?: (prompt: string, options: any) => Promise<any> | Response
  id: string
  name: string
  output: 'audio' | 'file' | 'image' | 'json' | 'text' | 'video'
  settings?: GroupField
  supportsPromptOptimization?: boolean
}

export interface GenerationConfig {
  models: GenerationModel[]
  provider: string
}

export type GenerateTextarea<T = any> = (args: {
  collectionSlug: CollectionSlug
  doc: T
  documentId?: number | string
  locale?: string
  options?: any
}) => Promise<string> | string

export interface Endpoints {
  textarea: Omit<Endpoint, 'root'>
  upload: Omit<Endpoint, 'root'>
}

export type ActionMenuItems =
  | 'Compose'
  | 'Expand'
  | 'Proofread'
  | 'Rephrase'
  | 'Settings'
  | 'Simplify'
  | 'Summarize'
  | 'Tone'
  | 'Translate'

export type ActionPromptOptions = {
  layout?: string
  locale?: string
  prompt?: string
  systemPrompt?: string
}

export type ActionPrompt = {
  layout?: (options?: ActionPromptOptions) => string
  name: ActionMenuItems
  system: (options: ActionPromptOptions) => string
}

export type SeedPromptOptions = {
  fieldLabel: string
  fieldSchemaPaths: Record<string, any>
  fieldType: string
  path: string
}

export type SeedPromptData = Omit<
  TypedCollection[typeof PLUGIN_INSTRUCTIONS_TABLE],
  'createdAt' | 'id' | 'updatedAt'
>

export type SeedPromptResult =
  | {
      data?: SeedPromptData
    }
  | {
      data?: SeedPromptData
      prompt: string
      system: string
    }
  | false
  | undefined
  | void

export type SeedPromptFunction = (
  options: SeedPromptOptions,
) => Promise<SeedPromptResult> | SeedPromptResult

export type ActionMenuEvents =
  | 'onCompose'
  | 'onExpand'
  | 'onProofread'
  | 'onRephrase'
  | 'onSettings'
  | 'onSimplify'
  | 'onSummarize'
  | 'onTone'
  | 'onTranslate'

export type UseMenuEvents = {
  [key in ActionMenuEvents]?: (data?: unknown) => void
}

export type UseMenuOptions = {
  isConfigAllowed: boolean
}

export type BaseItemProps<T = any> = {
  children?: React.ReactNode
  disabled?: boolean
  hideIcon?: boolean
  isActive?: boolean
  isMenu?: boolean
  onClick: (data?: unknown) => void
  onMouseEnter?: MouseEventHandler<T> | undefined
  onMouseLeave?: MouseEventHandler<T> | undefined
  style?: CSSProperties | undefined
  title?: string
}

export type ImageReference = {
  data: Blob
  name: string
  size: number
  type: string
  url: string
}

export type GenerateImageParams = {
  images?: ImageReference[]
  size?: ImageGenerateParams['size']
  style?: ImageGenerateParams['style']
  version?: ImageGenerateParams['model']
}

export type SerializedPromptField = {
  collections?: CollectionSlug[]
  name: string
}

export type PromptFieldGetterContext = {
  collection: CollectionSlug
  type: string
}

export type PromptField = {
  // If not provided, the value will be returned from the data object as-is
  getter?: (data: object, ctx: PromptFieldGetterContext) => Promise<string> | string
} & SerializedPromptField
