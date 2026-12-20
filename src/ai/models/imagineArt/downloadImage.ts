import type { IncomingMessage } from 'node:http'
import type { LookupFunction } from 'node:net'

import { imageDimensionsFromData } from 'image-dimensions'
import ipaddr from 'ipaddr.js'
import { lookup } from 'node:dns'
import { get } from 'node:https'
import { isIP } from 'node:net'

const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_IMAGE_PIXELS = 16 * 1024 * 1024
const GLOBAL_IPV6 = ipaddr.IPv6.parseCIDR('2000::/3')

const isPublicAddress = (address: string) => {
  const parsed = ipaddr.process(address)
  return parsed.range() === 'unicast' && (parsed.kind() === 'ipv4' || parsed.match(GLOBAL_IPV6))
}

// Resolve and validate the actual addresses used by TLS, avoiding a second DNS lookup.
const lookupPublicAddress: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true }, (error, addresses) => {
    if (error) {
      callback(error, '', 0)
      return
    }
    const [first] = addresses
    if (!first || addresses.some(({ address }) => !isPublicAddress(address))) {
      callback(new Error('ImagineArt image download requires a public destination.'), '', 0)
      return
    }
    if (options.all) {
      callback(null, addresses)
    } else {
      callback(null, first.address, first.family)
    }
  })
}

const getImageMimeType = (buffer: Buffer) => {
  const image = imageDimensionsFromData(buffer)
  if (!image || !['jpeg', 'png', 'webp'].includes(image.type) || !image.width || !image.height) {
    throw new Error('ImagineArt returned an invalid or unsupported image format.')
  }
  if (image.width * image.height > MAX_IMAGE_PIXELS) {
    throw new Error('ImagineArt returned an image with excessively large dimensions.')
  }
  return `image/${image.type}`
}

export const downloadImage = async (imageUrl: string, signal: AbortSignal) => {
  const url = new URL(imageUrl)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    isIP(url.hostname.replace(/^\[|\]$/g, ''))
  ) {
    throw new Error('ImagineArt image download requires a public HTTPS URL.')
  }

  // No redirects, caller headers, or provider credentials are forwarded to the file host.
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const request = get(url, { agent: false, lookup: lookupPublicAddress, signal }, resolve)
    request.once('error', reject)
  })
  try {
    if (response.statusCode !== 200) {
      throw new Error(`ImagineArt image download failed (${response.statusCode})`)
    }
    const length = Number(response.headers['content-length'])
    if (length > MAX_IMAGE_BYTES) {
      throw new Error('ImagineArt returned an image larger than 20 MiB.')
    }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of response) {
      const bytes = Buffer.from(chunk)
      size += bytes.byteLength
      if (size > MAX_IMAGE_BYTES) {
        throw new Error('ImagineArt returned an image larger than 20 MiB.')
      }
      chunks.push(bytes)
    }
    if (!size) {
      throw new Error('ImagineArt returned an empty image file.')
    }

    const buffer = Buffer.concat(chunks, size)
    const outputMimeType = getImageMimeType(buffer)
    const declaredType = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
    if (
      declaredType &&
      declaredType !== 'application/octet-stream' &&
      declaredType !== outputMimeType
    ) {
      throw new Error('ImagineArt returned an image with mismatched content type.')
    }
    return { buffer, outputMimeType }
  } finally {
    response.destroy()
  }
}
