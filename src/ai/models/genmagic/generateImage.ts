import type { GenerateImageParams } from '../../../types.js'
import type { ResolvedProviderConfig } from '../../providers/resolveProviderConfig.js'

import { resolveProviderConfig } from '../../providers/resolveProviderConfig.js'

export const GENMAGIC_IMAGE_MODELS = [
  'google/gemini-nano-banana-3',
  'google/gemini-nano-banana-2.1',
  'black-forest-labs/flux-3-image-klein',
  'black-forest-labs/flux-3-1-image',
  'openai/gpt-image-2.6-flare',
  'bytedance-seed/seedream-5-5',
  'recraft/recraft-v4.1',
] as const

export const GENMAGIC_IMAGE_SIZES = [
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '1792x1024',
  '1024x1792',
] as const

export const GENMAGIC_OUTPUT_FORMATS = ['png', 'jpeg', 'webp'] as const

export type GenMagicOutputFormat = (typeof GENMAGIC_OUTPUT_FORMATS)[number]

const REQUEST_TIMEOUT_MS = 300_000
const MAX_REFERENCE_IMAGES = 16

type GenMagicImageResponse = {
  data?: { b64_json?: string; revised_prompt?: string }[]
  error?: { message?: string } | string
  message?: string
}

const errorMessage = (body: unknown, fallback: string): string => {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    if (record.error && typeof record.error === 'object') {
      const nested = (record.error as Record<string, unknown>).message
      if (typeof nested === 'string' && nested) {
        return nested
      }
    }
    for (const value of [record.error, record.message]) {
      if (typeof value === 'string' && value) {
        return value
      }
    }
  }
  return fallback
}

const detectMimeType = (buffer: Buffer, fallback: GenMagicOutputFormat): string => {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png'
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }
  return `image/${fallback}`
}

export const getGenMagicFileExtension = (outputMimeType: string) => {
  if (outputMimeType === 'image/jpeg') {
    return 'jpeg'
  }
  if (outputMimeType === 'image/webp') {
    return 'webp'
  }
  return 'png'
}

export const generateImage = async (
  prompt: string,
  {
    images = [],
    model = 'google/gemini-nano-banana-3',
    outputFormat = 'png',
    providerConfig = resolveProviderConfig().genmagic,
    size = '1024x1024',
  }: {
    model?: string
    outputFormat?: string
    providerConfig?: ResolvedProviderConfig['genmagic']
    size?: string
  } & Omit<GenerateImageParams, 'size'> = {},
) => {
  if (!prompt.trim() || prompt.length > 4000) {
    throw new Error('GenMagic requires a prompt between 1 and 4,000 characters.')
  }
  if (!GENMAGIC_IMAGE_MODELS.includes(model as (typeof GENMAGIC_IMAGE_MODELS)[number])) {
    throw new Error(`Unsupported GenMagic model: ${model}`)
  }
  if (!GENMAGIC_IMAGE_SIZES.includes(size as (typeof GENMAGIC_IMAGE_SIZES)[number])) {
    throw new Error(`Unsupported GenMagic image size: ${size}`)
  }
  if (
    !GENMAGIC_OUTPUT_FORMATS.includes(outputFormat as GenMagicOutputFormat)
  ) {
    throw new Error(`Unsupported GenMagic output format: ${outputFormat}`)
  }
  if (images.length > MAX_REFERENCE_IMAGES) {
    throw new Error(`GenMagic supports at most ${MAX_REFERENCE_IMAGES} reference images.`)
  }
  if (!providerConfig.apiKey) {
    throw new Error(
      'GenMagic API key is not configured. Set GENMAGIC_API_KEY or providers.genmagic.apiKey.',
    )
  }

  const baseURL = providerConfig.baseURL.replace(/\/$/, '')
  const referenceDataUrls = images.length
    ? await Promise.all(
        images.map(async (img) => {
          const bytes = Buffer.from(await img.data.arrayBuffer())
          const mime = img.data.type && img.data.type.startsWith('image/') ? img.data.type : 'image/png'
          return `data:${mime};base64,${bytes.toString('base64')}`
        }),
      )
    : undefined

  const payload: Record<string, unknown> = {
    model,
    n: 1,
    output_format: outputFormat,
    prompt,
    response_format: 'b64_json',
    size,
    ...(referenceDataUrls ? { image: referenceDataUrls } : {}),
  }

  const response = await fetch(`${baseURL}/images/generations`, {
    body: JSON.stringify(payload),
    headers: {
      'X-GenMagic-Client': 'payload-ai/1.0.0',
      ...providerConfig.headers,
      Authorization: `Bearer ${providerConfig.apiKey}`,
      'Content-Type': 'application/json',
    },
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })

  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(
      `GenMagic image generation failed (${response.status}): ${errorMessage(body, response.statusText)}`,
    )
  }

  const item = (body as GenMagicImageResponse | null)?.data?.[0]
  if (!item || typeof item.b64_json !== 'string' || !item.b64_json) {
    throw new Error('GenMagic image generation completed without image bytes')
  }

  const buffer = Buffer.from(item.b64_json, 'base64')
  if (!buffer.byteLength) {
    throw new Error('GenMagic image generation returned empty image bytes')
  }

  const outputMimeType = detectMimeType(buffer, outputFormat as GenMagicOutputFormat)

  return {
    alt: item.revised_prompt || prompt,
    buffer,
    outputMimeType,
  }
}
