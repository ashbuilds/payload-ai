import { imageDimensionsFromData } from 'image-dimensions'

import type { GenerateImageParams } from '../../../types.js'
import type { ResolvedProviderConfig } from '../../providers/resolveProviderConfig.js'

import { resolveProviderConfig } from '../../providers/resolveProviderConfig.js'

// Models checked against GET https://api.martllm.com/v1/models/<id> (Dec 2026).
// All four take the same `size` values; the first three also take reference images.
export const MARTLLM_IMAGE_MODELS = [
  { label: 'Nano Banana 2', value: 'google/nano-banana-2' },
  { label: 'Seedream 4.5', value: 'bytedance/seedream-4.5' },
  { label: 'Flux 2 Pro', value: 'venice/flux-2-pro' },
  { label: 'Z-Image Turbo', value: 'venice/z-image-turbo' },
] as const

const TEXT_ONLY_MODELS = new Set(['venice/z-image-turbo'])

export const MARTLLM_IMAGE_SIZES = [
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '1024x768',
  '768x1024',
] as const

// The API takes up to 8 pictures and a request under 10 MB; base64 adds a third.
const MAX_REFERENCE_IMAGES = 8
const MAX_REFERENCE_BYTES = 7 * 1024 * 1024
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 5 * 60 * 1000

type ImagesResponse = {
  data?: { b64_json?: string; revised_prompt?: string }[]
  error?: { code?: string; fix?: string; message?: string }
}

const toDataUri = async (image: NonNullable<GenerateImageParams['images']>[number]) => {
  const type = image.type || image.data.type
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
    throw new Error(`MartLLM takes PNG, JPEG or WebP reference images, not ${type || 'unknown'}.`)
  }
  const bytes = Buffer.from(await image.data.arrayBuffer())
  return { bytes: bytes.byteLength, uri: `data:${type};base64,${bytes.toString('base64')}` }
}

const getImageMimeType = (buffer: Buffer) => {
  const image = imageDimensionsFromData(buffer)
  if (!image || !['jpeg', 'png', 'webp'].includes(image.type) || !image.width || !image.height) {
    throw new Error('MartLLM returned an invalid or unsupported image format.')
  }
  if (image.width * image.height > MAX_IMAGE_PIXELS) {
    throw new Error('MartLLM returned an image with excessively large dimensions.')
  }
  return `image/${image.type}`
}

export const generateImage = async (
  prompt: string,
  {
    images = [],
    model = 'google/nano-banana-2',
    providerConfig = resolveProviderConfig().martllm,
    size = '1024x1024',
  }: {
    model?: string
    providerConfig?: ResolvedProviderConfig['martllm']
    size?: string
  } & Omit<GenerateImageParams, 'size'> = {},
) => {
  if (!prompt.trim()) {
    throw new Error('MartLLM image generation requires a prompt.')
  }
  if (!MARTLLM_IMAGE_MODELS.some((option) => option.value === model)) {
    throw new Error(`Unsupported MartLLM image model: ${model}`)
  }
  if (!MARTLLM_IMAGE_SIZES.includes(size as (typeof MARTLLM_IMAGE_SIZES)[number])) {
    throw new Error(`Unsupported MartLLM image size: ${size}`)
  }
  if (images.length && TEXT_ONLY_MODELS.has(model)) {
    throw new Error(
      `${model} makes pictures from words only. Remove the sample images or pick another MartLLM model.`,
    )
  }
  if (images.length > MAX_REFERENCE_IMAGES) {
    throw new Error(`MartLLM takes at most ${MAX_REFERENCE_IMAGES} reference images.`)
  }
  if (!providerConfig.apiKey) {
    throw new Error(
      'MartLLM API key is not configured. Set MARTLLM_API_KEY or providers.martllm.apiKey.',
    )
  }

  const references = await Promise.all(images.map(toDataUri))
  if (references.reduce((total, image) => total + image.bytes, 0) > MAX_REFERENCE_BYTES) {
    throw new Error('MartLLM reference images must add up to less than 7 MB.')
  }

  const response = await fetch(`${providerConfig.baseURL.replace(/\/$/, '')}/images/generations`, {
    body: JSON.stringify({
      model,
      n: 1,
      prompt,
      response_format: 'b64_json',
      size,
      ...(references.length ? { input_images: references.map((image) => image.uri) } : {}),
      ...(providerConfig.maxCost !== undefined ? { max_cost: providerConfig.maxCost } : {}),
    }),
    headers: {
      ...providerConfig.headers,
      Authorization: `Bearer ${providerConfig.apiKey}`,
      'Content-Type': 'application/json',
    },
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })

  const body = (await response.json().catch(() => null)) as ImagesResponse | null
  if (!response.ok) {
    const error = body?.error
    const reason = [error?.message || response.statusText, error?.fix].filter(Boolean).join(' ')
    throw new Error(`MartLLM image generation failed (${response.status}): ${reason}`)
  }

  const first = body?.data?.[0]
  if (!first?.b64_json) {
    throw new Error('MartLLM image generation completed without an image')
  }
  const buffer = Buffer.from(first.b64_json, 'base64')

  return {
    alt: first.revised_prompt || prompt,
    buffer,
    outputMimeType: getImageMimeType(buffer),
  }
}

export const getMartLLMFileExtension = (outputMimeType: string) => {
  if (outputMimeType === 'image/jpeg') {
    return 'jpeg'
  }
  if (outputMimeType === 'image/webp') {
    return 'webp'
  }
  return 'png'
}
