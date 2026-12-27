import { afterEach, describe, expect, it, vi } from 'vitest'

import { generateImage } from '../generateImage.js'
import { createGenMagicConfig } from '../index.js'

const providerConfig = {
  apiKey: 'gm_live_test_key',
  baseURL: 'https://genmagic.co/api/v1',
  headers: undefined,
}

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const WEBP_BYTES = Buffer.from('RIFF\x10\x00\x00\x00WEBP', 'binary')

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
    status,
  })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('GenMagic image generation', () => {
  it('posts to /images/generations with b64_json and returns decoded PNG bytes', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        created: 1735257600,
        data: [{ b64_json: PNG_BYTES.toString('base64') }],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await generateImage('Minimal ceramic coffee dripper on warm oak', {
      model: 'black-forest-labs/flux-3-image-klein',
      outputFormat: 'png',
      providerConfig,
      size: '1536x1024',
    })

    expect(result.buffer).toEqual(PNG_BYTES)
    expect(result.outputMimeType).toBe('image/png')
    expect(result.alt).toBe('Minimal ceramic coffee dripper on warm oak')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://genmagic.co/api/v1/images/generations')
    expect(init.method).toBe('POST')
    expect(init.redirect).toBe('error')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.headers.Authorization).toBe('Bearer gm_live_test_key')
    expect(init.headers['X-GenMagic-Client']).toBe('payload-ai/1.0.0')
    expect(JSON.parse(init.body)).toEqual({
      model: 'black-forest-labs/flux-3-image-klein',
      n: 1,
      output_format: 'png',
      prompt: 'Minimal ceramic coffee dripper on warm oak',
      response_format: 'b64_json',
      size: '1536x1024',
    })
  })

  it('encodes reference images as data URLs for image-to-image editing', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        data: [{ b64_json: WEBP_BYTES.toString('base64'), revised_prompt: 'Studio packshot on marble' }],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const refBlob = new Blob([JPEG_BYTES], { type: 'image/jpeg' })
    const result = await generateImage('Place this bottle on a sunlit marble counter', {
      images: [
        {
          name: 'bottle.jpg',
          type: 'image/jpeg',
          data: refBlob,
          size: refBlob.size,
          url: '/media/bottle.jpg',
        },
      ],
      outputFormat: 'webp',
      providerConfig,
    })

    expect(result.buffer).toEqual(WEBP_BYTES)
    expect(result.outputMimeType).toBe('image/webp')
    expect(result.alt).toBe('Studio packshot on marble')

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.image).toEqual([`data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`])
  })

  it('labels uploads with detected MIME type and extension in createGenMagicConfig', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        data: [{ b64_json: JPEG_BYTES.toString('base64') }],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const config = createGenMagicConfig(providerConfig)
    expect(config.provider).toBe('GenMagic')
    const model = config.models.find((m) => m.id === 'genmagic-image')!
    expect(model.fields).toEqual(['upload'])
    expect(model.output).toBe('image')

    const result = await model.handler!('A coastal lighthouse at dusk', { outputFormat: 'jpeg' })
    expect(result.file.name).toMatch(/^image_.*\.jpeg$/)
    expect(result.file.mimetype).toBe('image/jpeg')
    expect(result.file.data).toEqual(JPEG_BYTES)
    expect(result.file.size).toBe(JPEG_BYTES.byteLength)
    expect(result.data.alt).toBe('A coastal lighthouse at dusk')
  })

  it('surfaces upstream API errors cleanly', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({ error: { message: 'Insufficient credit balance.' } }, 402),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(generateImage('A quiet forest path', { providerConfig })).rejects.toThrow(
      'GenMagic image generation failed (402): Insufficient credit balance.',
    )
  })

  it('rejects missing API key, unsupported model, size, or output format before fetching', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateImage('A mountain lake', {
        providerConfig: { ...providerConfig, apiKey: undefined },
      }),
    ).rejects.toThrow('GENMAGIC_API_KEY')

    await expect(
      generateImage('A mountain lake', { model: 'unknown/model', providerConfig }),
    ).rejects.toThrow('Unsupported GenMagic model')

    await expect(
      generateImage('A mountain lake', { providerConfig, size: '999x999' }),
    ).rejects.toThrow('Unsupported GenMagic image size')

    await expect(
      generateImage('A mountain lake', { outputFormat: 'gif', providerConfig }),
    ).rejects.toThrow('Unsupported GenMagic output format')

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
