import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { downloadImage } from '../downloadImage.js'
import { createImagineArtConfig } from '../index.js'

const { dnsLookup, httpsGet } = vi.hoisted(() => ({ dnsLookup: vi.fn(), httpsGet: vi.fn() }))
vi.mock('node:dns', () => ({ lookup: dnsLookup }))
vi.mock('node:https', () => ({ get: httpsGet }))

const url = 'https://cdn.example/image.png?signature=example'
const signal = () => AbortSignal.timeout(1000)
let png: Buffer

const mockResponse = (chunks: Buffer[], headers: Record<string, string> = {}, statusCode = 200) => {
  httpsGet.mockImplementation((requestUrl, options, callback) => {
    const request = new EventEmitter()
    queueMicrotask(() => {
      options.lookup(requestUrl.hostname, { all: true }, (error: Error | null) => {
        if (error) {
          request.emit('error', error)
          return
        }
        callback(Object.assign(Readable.from(chunks), { headers, statusCode }))
      })
    })
    return request
  })
}

beforeEach(async () => {
  vi.resetAllMocks()
  dnsLookup.mockImplementation((_hostname, _options, callback) =>
    callback(null, [{ address: '8.8.8.8', family: 4 }]),
  )
  png = await sharp({ create: { background: '#ff0000', channels: 3, height: 1, width: 1 } })
    .png()
    .toBuffer()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ImagineArt generated file downloads', () => {
  it('completes the provider handler with genuine image bytes and Payload file metadata', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { id: 'gen_complete', status: 'pending' } }), {
          status: 202,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: { id: 'gen_complete', images: [{ url }], status: 'completed' } }),
        ),
      )
    vi.stubGlobal('fetch', fetchMock)
    mockResponse([png], { 'content-type': 'image/png' })
    const config = createImagineArtConfig({
      apiKey: 'fixture-only',
      baseURL: 'https://api.imagine.art/v1',
      headers: undefined,
    })
    const model = config.models[0]
    const result = await model.handler!('A fixture image', { pollIntervalMs: 0 })
    expect(result.file.data).toEqual(png)
    expect(result.file.name).toMatch(/\.png$/)
    expect(result.file.mimetype).toBe('image/png')
    expect(result.file.size).toBe(png.length)
    expect(result.data.alt).toBe('A fixture image')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('downloads an actual image from the validated public destination without credentials', async () => {
    mockResponse([png], { 'content-type': 'image/png' })
    await expect(downloadImage(url, signal())).resolves.toEqual({
      buffer: png,
      outputMimeType: 'image/png',
    })
    const [requestUrl, options] = httpsGet.mock.calls[0]
    expect(requestUrl.href).toBe(url)
    expect(options.agent).toBe(false)
    expect(options.headers).toBeUndefined()
    expect(dnsLookup).toHaveBeenCalledOnce()
  })

  it.each([
    'http://cdn.example/a.png',
    'https://user:pass@cdn.example/a.png',
    'https://127.0.0.1/a.png',
    'https://cdn.example:8443/a.png',
  ])('rejects disallowed download URLs', async (unsafeUrl) => {
    await expect(downloadImage(unsafeUrl, signal())).rejects.toThrow('public HTTPS URL')
    expect(httpsGet).not.toHaveBeenCalled()
  })

  it.each(['127.0.0.1', '10.10.0.1', '169.254.1.1', '::1', 'fc00::1'])(
    'rejects non-public DNS addresses',
    async (address) => {
      dnsLookup.mockImplementation((_hostname, _options, callback) =>
        callback(null, [{ address, family: address.includes(':') ? 6 : 4 }]),
      )
      mockResponse([png])
      await expect(downloadImage(url, signal())).rejects.toThrow('public destination')
    },
  )

  it.each(['jpeg', 'webp'] as const)('accepts a genuine %s download', async (format) => {
    const buffer = await sharp(png).toFormat(format).toBuffer()
    mockResponse([buffer], { 'content-type': `image/${format}` })
    await expect(downloadImage(url, signal())).resolves.toEqual({
      buffer,
      outputMimeType: `image/${format}`,
    })
  })

  it('rejects a DNS response containing both public and private destinations', async () => {
    dnsLookup.mockImplementation((_hostname, _options, callback) =>
      callback(null, [
        { address: '8.8.8.8', family: 4 },
        { address: '10.0.0.1', family: 4 },
      ]),
    )
    mockResponse([png])
    await expect(downloadImage(url, signal())).rejects.toThrow('public destination')
  })

  it('aborts a stalled download request', async () => {
    httpsGet.mockImplementation((_url, options) => {
      const request = new EventEmitter()
      options.signal.addEventListener(
        'abort',
        () => request.emit('error', new Error('Download aborted')),
        { once: true },
      )
      return request
    })
    await expect(downloadImage(url, AbortSignal.timeout(100))).rejects.toThrow('Download aborted')
  })

  it('rejects excessive image dimensions', async () => {
    const oversized = Buffer.from(png)
    oversized.writeUInt32BE(5000, 16)
    oversized.writeUInt32BE(5000, 20)
    mockResponse([oversized], { 'content-type': 'image/png' })
    await expect(downloadImage(url, signal())).rejects.toThrow('excessively large dimensions')
  })

  it('does not follow a redirect', async () => {
    mockResponse([], { location: 'https://other.example/image.png' }, 302)
    await expect(downloadImage(url, signal())).rejects.toThrow('302')
    expect(httpsGet).toHaveBeenCalledOnce()
  })

  it('rejects an oversized declared file or stream', async () => {
    mockResponse([png], { 'content-length': String(21 * 1024 * 1024) })
    await expect(downloadImage(url, signal())).rejects.toThrow('larger than 20 MiB')
    mockResponse([Buffer.alloc(11 * 1024 * 1024), Buffer.alloc(10 * 1024 * 1024)])
    await expect(downloadImage(url, signal())).rejects.toThrow('larger than 20 MiB')
  })

  it('rejects empty, invalid, and mismatched image contents', async () => {
    mockResponse([], { 'content-type': 'image/png' })
    await expect(downloadImage(url, signal())).rejects.toThrow('empty')
    mockResponse([Buffer.from('not an image')], { 'content-type': 'image/png' })
    await expect(downloadImage(url, signal())).rejects.toThrow('invalid or unsupported')
    mockResponse([png.subarray(0, 8)], { 'content-type': 'image/png' })
    await expect(downloadImage(url, signal())).rejects.toThrow('invalid or unsupported')
    mockResponse([png], { 'content-type': 'image/jpeg' })
    await expect(downloadImage(url, signal())).rejects.toThrow('mismatched content type')
  })
})
