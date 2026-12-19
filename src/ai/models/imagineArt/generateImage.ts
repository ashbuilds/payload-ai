import type { GenerateImageParams } from '../../../types.js'
import type { ResolvedProviderConfig } from '../../providers/resolveProviderConfig.js'

import { resolveProviderConfig } from '../../providers/resolveProviderConfig.js'

// Text-to-image models only. The edit models need public image URLs, and the
// plugin hands handlers reference-image bytes, so wiring those up here would
// mean forwarding media URLs the deployment never agreed to expose.
export const IMAGINEART_IMAGE_MODELS = [
  'imagineart-2.0',
  'imagineart-1.5-pro',
  'imagineart-1.5',
] as const

// Aspect ratios every model above accepts (checked against GET /models).
export const IMAGINEART_ASPECT_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'] as const

const POLL_INTERVAL_MS = 3000
const POLL_TIMEOUT_MS = 10 * 60 * 1000

type Generation = {
  error?: string
  id?: string
  images?: { url?: string }[]
  status?: string
}

const errorMessage = (body: unknown, fallback: string): string => {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    const data = record.data as Record<string, unknown> | undefined
    for (const value of [data?.error, data?.message, record.error, record.message]) {
      if (typeof value === 'string' && value) {
        return value
      }
    }
  }
  return fallback
}

const readGeneration = async (response: Response, action: string): Promise<Generation> => {
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(
      `ImagineArt ${action} failed (${response.status}): ${errorMessage(body, response.statusText)}`,
    )
  }
  const data = (body as { data?: Generation } | null)?.data
  if (!data || typeof data !== 'object') {
    throw new Error(`ImagineArt ${action} returned an unexpected response`)
  }
  return data
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export const generateImage = async (
  prompt: string,
  {
    aspectRatio = '1:1',
    images = [],
    model = 'imagineart-2.0',
    pollIntervalMs = POLL_INTERVAL_MS,
    pollTimeoutMs = POLL_TIMEOUT_MS,
    providerConfig = resolveProviderConfig().imagineArt,
  }: {
    aspectRatio?: string
    model?: string
    pollIntervalMs?: number
    pollTimeoutMs?: number
    providerConfig?: ResolvedProviderConfig['imagineArt']
  } & GenerateImageParams = {},
) => {
  if (images?.length) {
    throw new Error(
      'ImagineArt image generation does not support reference images yet. Remove the sample images or pick another image model.',
    )
  }
  if (!IMAGINEART_IMAGE_MODELS.includes(model as (typeof IMAGINEART_IMAGE_MODELS)[number])) {
    throw new Error(`Unsupported ImagineArt model: ${model}`)
  }
  if (
    !IMAGINEART_ASPECT_RATIOS.includes(aspectRatio as (typeof IMAGINEART_ASPECT_RATIOS)[number])
  ) {
    throw new Error(`Unsupported ImagineArt aspect ratio: ${aspectRatio}`)
  }
  if (!providerConfig.apiKey) {
    throw new Error(
      'ImagineArt API key is not configured. Set IMAGINE_API_KEY or providers.imagineArt.apiKey.',
    )
  }

  const baseURL = providerConfig.baseURL.replace(/\/$/, '')
  const headers = {
    ...providerConfig.headers,
    Authorization: `Bearer ${providerConfig.apiKey}`,
    'Content-Type': 'application/json',
  }

  // Generations are async: submit returns 202 with an id, then we poll the
  // status endpoint until it completes or fails.
  const submitted = await readGeneration(
    await fetch(`${baseURL}/image/generate`, {
      body: JSON.stringify({ input: { aspect_ratio: aspectRatio, prompt }, model }),
      headers,
      method: 'POST',
    }),
    'image generation',
  )
  if (!submitted.id) {
    throw new Error('ImagineArt image generation returned no generation id')
  }

  let generation = submitted
  const deadline = Date.now() + pollTimeoutMs
  while (generation.status !== 'completed' && generation.status !== 'failed') {
    if (Date.now() >= deadline) {
      throw new Error(`ImagineArt image generation timed out (generation ${submitted.id})`)
    }
    await sleep(pollIntervalMs)
    generation = await readGeneration(
      await fetch(`${baseURL}/generations/${encodeURIComponent(submitted.id)}/status`, {
        headers,
      }),
      'status check',
    )
  }

  if (generation.status === 'failed') {
    throw new Error(
      `ImagineArt image generation failed: ${generation.error || 'the generation did not complete'}`,
    )
  }

  const imageUrl = generation.images?.[0]?.url
  if (!imageUrl) {
    throw new Error('ImagineArt image generation completed without an image')
  }

  // Output URLs are signed and temporary, so download the bytes now and let
  // Payload store the file like it does for the other image providers.
  const download = await fetch(imageUrl)
  if (!download.ok) {
    throw new Error(`ImagineArt image download failed (${download.status})`)
  }
  const outputMimeType = (download.headers.get('content-type') || '').split(';')[0].trim()
  if (!outputMimeType.startsWith('image/')) {
    throw new Error(`ImagineArt returned a non-image file (${outputMimeType || 'unknown type'})`)
  }
  const buffer = Buffer.from(await download.arrayBuffer())
  if (!buffer.byteLength) {
    throw new Error('ImagineArt returned an empty image file')
  }

  return {
    alt: prompt,
    buffer,
    outputMimeType,
  }
}

export const getImagineArtFileExtension = (outputMimeType: string) => {
  if (outputMimeType === 'image/jpeg') {
    return 'jpeg'
  }
  if (outputMimeType === 'image/webp') {
    return 'webp'
  }
  return 'png'
}
