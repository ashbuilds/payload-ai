import { afterEach, describe, expect, it, vi } from 'vitest'

import { generateImage } from '../generateImage.js'
import { createMartLLMConfig } from '../index.js'

// A real 2x2 PNG, so the format check runs on actual image bytes.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg=='

const providerConfig = {
  apiKey: 'martllm-key',
  baseURL: 'https://api.martllm.com/v1',
  headers: undefined,
  maxCost: undefined,
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    status,
  })

const reference = (type = 'image/png') => {
  const bytes = Buffer.from(PNG_BASE64, 'base64')
  return {
    data: new Blob([bytes], { type }),
    name: 'ref.png',
    size: bytes.byteLength,
    type,
    url: 'https://cms.example/media/ref.png',
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('MartLLM image generation', () => {
  it('sends one request and returns the picture from the same reply', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ data: [{ b64_json: PNG_BASE64 }], usage: { cost_usd: 0.0124 } }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const result = await generateImage('A lighthouse at dawn', {
      providerConfig,
      size: '1536x1024',
    })

    expect(result.buffer).toEqual(Buffer.from(PNG_BASE64, 'base64'))
    expect(result.outputMimeType).toBe('image/png')
    expect(result.alt).toBe('A lighthouse at dawn')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.martllm.com/v1/images/generations')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.headers.Authorization).toBe('Bearer martllm-key')
    expect(JSON.parse(init.body)).toEqual({
      model: 'google/nano-banana-2',
      n: 1,
      prompt: 'A lighthouse at dawn',
      response_format: 'b64_json',
      size: '1536x1024',
    })
  })

  it('sends sample images as reference images and the max cost when set', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ b64_json: PNG_BASE64 }] }))
    vi.stubGlobal('fetch', fetchMock)

    await generateImage('Make the sky blue', {
      images: [reference()],
      model: 'bytedance/seedream-4.5',
      providerConfig: { ...providerConfig, maxCost: 0.05 },
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.model).toBe('bytedance/seedream-4.5')
    expect(body.input_images).toEqual([`data:image/png;base64,${PNG_BASE64}`])
    expect(body.max_cost).toBe(0.05)
  })

  it('surfaces the API error and its fix instead of uploading nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: 'max_cost_too_low',
              fix: 'Raise max_cost to at least 0.0124.',
              message: 'This picture costs more than max_cost.',
            },
          },
          400,
        ),
      ),
    )

    await expect(generateImage('A lighthouse', { providerConfig })).rejects.toThrow(
      'MartLLM image generation failed (400): This picture costs more than max_cost. Raise max_cost to at least 0.0124.',
    )
  })

  it('rejects a reply without an image or with bytes that are not an image', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ data: [] })))
    await expect(generateImage('A lighthouse', { providerConfig })).rejects.toThrow(
      'completed without an image',
    )

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          jsonResponse({ data: [{ b64_json: Buffer.from('not an image').toString('base64') }] }),
        ),
    )
    await expect(generateImage('A lighthouse', { providerConfig })).rejects.toThrow(
      'invalid or unsupported image format',
    )
  })

  it('checks the request before sending anything', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(generateImage(' ', { providerConfig })).rejects.toThrow('requires a prompt')
    await expect(
      generateImage('A lighthouse', { model: 'unknown/model', providerConfig }),
    ).rejects.toThrow('Unsupported MartLLM image model')
    await expect(
      generateImage('A lighthouse', { providerConfig, size: '999x999' }),
    ).rejects.toThrow('Unsupported MartLLM image size')
    await expect(
      generateImage('A lighthouse', {
        images: [reference()],
        model: 'venice/z-image-turbo',
        providerConfig,
      }),
    ).rejects.toThrow('makes pictures from words only')
    await expect(
      generateImage('A lighthouse', { images: [reference('image/gif')], providerConfig }),
    ).rejects.toThrow('PNG, JPEG or WebP')
    await expect(
      generateImage('A lighthouse', {
        images: Array.from({ length: 9 }, () => reference()),
        providerConfig,
      }),
    ).rejects.toThrow('at most 8 reference images')
    await expect(
      generateImage('A lighthouse', { providerConfig: { ...providerConfig, apiKey: undefined } }),
    ).rejects.toThrow('MARTLLM_API_KEY')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('labels the upload with the image type and the prompt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(jsonResponse({ data: [{ b64_json: PNG_BASE64 }] })),
    )
    const config = createMartLLMConfig(providerConfig)
    expect(config.provider).toBe('MartLLM')
    const model = config.models.find((m) => m.id === 'martllm-image')!
    expect(model.fields).toEqual(['upload'])
    expect(model.output).toBe('image')

    const result = await model.handler!('A red apple on a white table', {})
    expect(result.file.mimetype).toBe('image/png')
    expect(result.file.name).toMatch(/^image_.*\.png$/)
    expect(result.data.alt).toBe('A red apple on a white table')
  })
})
