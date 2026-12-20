import { setTimeout as sleep } from 'node:timers/promises'

import type { GenerateImageParams } from '../../../types.js'
import type { ResolvedProviderConfig } from '../../providers/resolveProviderConfig.js'

import { resolveProviderConfig } from '../../providers/resolveProviderConfig.js'
import { downloadImage } from './downloadImage.js'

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
const REQUEST_TIMEOUT_MS = 30_000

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

const getRetryDelay = (response: Response, fallback: number) => {
  const retryAfter = response.headers.get('retry-after')
  if (retryAfter === null) {
    return fallback
  }
  const seconds = Number(retryAfter)
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now()
  return Number.isFinite(delay) ? Math.max(fallback, delay) : fallback
}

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
  if (!prompt.trim() || prompt.length > 2000) {
    throw new Error('ImagineArt requires a prompt between 1 and 2,000 characters.')
  }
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

  if (
    !Number.isSafeInteger(pollTimeoutMs) ||
    pollTimeoutMs <= 0 ||
    !Number.isSafeInteger(pollIntervalMs) ||
    pollIntervalMs < 0
  ) {
    throw new Error('Invalid ImagineArt polling configuration')
  }

  const deadline = Date.now() + Math.min(pollTimeoutMs, POLL_TIMEOUT_MS)
  const overallSignal = AbortSignal.timeout(Math.min(pollTimeoutMs, POLL_TIMEOUT_MS))
  const requestSignal = () =>
    AbortSignal.any([overallSignal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
  // Submit once. Retrying a paid generation could create a duplicate job.
  const submitted = await readGeneration(
    await fetch(`${baseURL}/image/generate`, {
      body: JSON.stringify({ input: { aspect_ratio: aspectRatio, prompt }, model }),
      headers,
      method: 'POST',
      redirect: 'error',
      signal: requestSignal(),
    }),
    'image generation',
  )
  if (typeof submitted.id !== 'string' || !submitted.id) {
    throw new Error('ImagineArt image generation returned no generation id')
  }

  let generation = submitted
  let delay = pollIntervalMs
  try {
    while (generation.status !== 'completed' && generation.status !== 'failed') {
      if (delay >= deadline - Date.now()) {
        throw new Error(`ImagineArt image generation timed out (generation ${submitted.id})`)
      }
      await sleep(delay, undefined, { signal: overallSignal })
      const response = await fetch(
        `${baseURL}/generations/${encodeURIComponent(submitted.id)}/status`,
        {
          headers,
          redirect: 'error',
          signal: requestSignal(),
        },
      )
      if (response.status === 429) {
        delay = getRetryDelay(response, Math.max(pollIntervalMs, 1000))
        await response.body?.cancel()
        continue
      }
      delay = pollIntervalMs
      generation = await readGeneration(response, 'status check')
    }
  } catch (error) {
    if (overallSignal.aborted || Date.now() >= deadline) {
      throw new Error(`ImagineArt image generation timed out (generation ${submitted.id})`)
    }
    throw error
  }

  if (generation.status === 'failed') {
    throw new Error(
      `ImagineArt image generation failed: ${generation.error || 'the generation did not complete'}`,
    )
  }

  const imageUrl = generation.images?.[0]?.url
  if (typeof imageUrl !== 'string' || !imageUrl) {
    throw new Error('ImagineArt image generation completed without an image')
  }

  const { buffer, outputMimeType } = await downloadImage(imageUrl, requestSignal())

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
