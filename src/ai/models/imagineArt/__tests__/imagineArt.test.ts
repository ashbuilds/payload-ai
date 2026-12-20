import { afterEach, describe, expect, it, vi } from 'vitest'

import { downloadImage } from '../downloadImage.js'
import { generateImage } from '../generateImage.js'
import { createImagineArtConfig } from '../index.js'

vi.mock('../downloadImage.js', () => ({ downloadImage: vi.fn() }))

const providerConfig = {
  apiKey: 'imagineart-key',
  baseURL: 'https://api.imagine.art/v1',
  headers: undefined,
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    status,
  })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('ImagineArt image generation', () => {
  it('submits, polls until completed, and downloads the image bytes', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ data: { id: 'gen_123', status: 'pending' }, status: 'success' }, 202),
      )
      .mockResolvedValueOnce(
        jsonResponse({ data: { id: 'gen_123', status: 'processing' }, status: 'success' }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            id: 'gen_123',
            images: [{ url: 'https://cdn.example/signed.png' }],
            status: 'completed',
          },
          status: 'success',
        }),
      )
    vi.mocked(downloadImage).mockResolvedValue({
      buffer: Buffer.from('png-bytes'),
      outputMimeType: 'image/png',
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await generateImage('A lighthouse at dawn', {
      aspectRatio: '16:9',
      pollIntervalMs: 0,
      providerConfig,
    })

    expect(result.buffer).toEqual(Buffer.from('png-bytes'))
    expect(result.outputMimeType).toBe('image/png')
    expect(result.alt).toBe('A lighthouse at dawn')

    const [submitUrl, submitInit] = fetchMock.mock.calls[0]
    expect(submitUrl).toBe('https://api.imagine.art/v1/image/generate')
    expect(submitInit.method).toBe('POST')
    expect(submitInit.headers.Authorization).toBe('Bearer imagineart-key')
    expect(JSON.parse(submitInit.body)).toEqual({
      input: { aspect_ratio: '16:9', prompt: 'A lighthouse at dawn' },
      model: 'imagineart-2.0',
    })
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.imagine.art/v1/generations/gen_123/status')
    expect(downloadImage).toHaveBeenCalledWith(
      'https://cdn.example/signed.png',
      expect.any(AbortSignal),
    )
    expect(submitInit.redirect).toBe('error')
    expect(submitInit.signal).toBeInstanceOf(AbortSignal)
  })

  it('labels the upload with the downloaded image metadata', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        data: {
          id: 'gen_456',
          images: [{ url: 'https://cdn.example/signed.jpg' }],
          status: 'completed',
        },
        status: 'success',
      }),
    )
    vi.mocked(downloadImage).mockResolvedValue({
      buffer: Buffer.from('jpeg-bytes'),
      outputMimeType: 'image/jpeg',
    })
    vi.stubGlobal('fetch', fetchMock)

    const config = createImagineArtConfig(providerConfig)
    expect(config.provider).toBe('ImagineArt')
    const model = config.models.find((m) => m.id === 'imagineart-image')!
    expect(model.fields).toEqual(['upload'])
    expect(model.output).toBe('image')

    const result = await model.handler!('A red barn', {})
    expect(result.file.name).toMatch(/^image_.*\.jpeg$/)
    expect(result.file.mimetype).toBe('image/jpeg')
    expect(result.file.data).toEqual(Buffer.from('jpeg-bytes'))
    expect(result.file.size).toBe(Buffer.byteLength('jpeg-bytes'))
    expect(result.data.alt).toBe('A red barn')
  })

  it('surfaces a failed generation instead of uploading nothing', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ data: { id: 'gen_789', status: 'pending' }, status: 'success' }, 202),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: { id: 'gen_789', error: 'upstream model error', status: 'failed' },
          status: 'success',
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateImage('A test prompt', { pollIntervalMs: 0, providerConfig }),
    ).rejects.toThrow('ImagineArt image generation failed: upstream model error')
  })

  it('waits and retries an idempotent status check on a 429', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'gen_rate', status: 'pending' } }, 202))
      .mockResolvedValueOnce(new Response(null, { headers: { 'Retry-After': '0' }, status: 429 }))
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            id: 'gen_rate',
            images: [{ url: 'https://cdn.example/image.png' }],
            status: 'completed',
          },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    vi.mocked(downloadImage).mockResolvedValue({
      buffer: Buffer.from('image'),
      outputMimeType: 'image/png',
    })
    await generateImage('A prompt', { pollIntervalMs: 0, providerConfig })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1][0]).toBe(fetchMock.mock.calls[2][0])
    expect(downloadImage).toHaveBeenCalledTimes(1)
  })

  it('stops when Retry-After exceeds the generation deadline', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'gen_rate', status: 'pending' } }, 202))
      .mockResolvedValueOnce(new Response(null, { headers: { 'Retry-After': '60' }, status: 429 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      generateImage('A prompt', { pollIntervalMs: 0, pollTimeoutMs: 500, providerConfig }),
    ).rejects.toThrow('timed out')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(downloadImage).not.toHaveBeenCalled()
  })

  it('aborts a stalled status request at the generation deadline', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: { id: 'gen_timeout', status: 'pending' } }, 202))
      .mockImplementationOnce(
        (_url, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            options.signal?.addEventListener(
              'abort',
              () => reject(new Error('Status request aborted')),
              {
                once: true,
              },
            )
          }),
      )
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      generateImage('A prompt', { pollIntervalMs: 0, pollTimeoutMs: 100, providerConfig }),
    ).rejects.toThrow('timed out')
    expect(downloadImage).not.toHaveBeenCalled()
  })

  it('does not retry a rate-limited paid submission', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ message: 'rate limited' }, 429))
    vi.stubGlobal('fetch', fetchMock)
    await expect(generateImage('A prompt', { providerConfig })).rejects.toThrow('429')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(downloadImage).not.toHaveBeenCalled()
  })

  it('surfaces API errors on submit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ message: 'invalid api key' }, 401)),
    )

    await expect(generateImage('A test prompt', { providerConfig })).rejects.toThrow(
      'ImagineArt image generation failed (401): invalid api key',
    )
  })

  it('rejects unsupported models, aspect ratios, and reference images before fetching', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateImage('A test prompt', { model: 'imagineart-2.0-edit', providerConfig }),
    ).rejects.toThrow('Unsupported ImagineArt model: imagineart-2.0-edit')
    await expect(
      generateImage('A test prompt', { aspectRatio: '21:9', providerConfig }),
    ).rejects.toThrow('Unsupported ImagineArt aspect ratio: 21:9')
    await expect(
      generateImage('A test prompt', {
        images: [{ name: 'x.png', type: 'image/png', data: new Blob(['x']), size: 1, url: '' }],
        providerConfig,
      }),
    ).rejects.toThrow('does not support reference images')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
