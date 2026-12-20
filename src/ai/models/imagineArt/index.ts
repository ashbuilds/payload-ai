import type { File } from 'payload'

import type { GenerationConfig } from '../../../types.js'
import type { ResolvedProviderConfig } from '../../providers/resolveProviderConfig.js'

import { resolveProviderConfig } from '../../providers/resolveProviderConfig.js'
import { generateFileNameByPrompt } from '../../utils/generateFileNameByPrompt.js'
import {
  generateImage,
  getImagineArtFileExtension,
  IMAGINEART_ASPECT_RATIOS,
  IMAGINEART_IMAGE_MODELS,
} from './generateImage.js'

export const createImagineArtConfig = (
  providerConfig: ResolvedProviderConfig['imagineArt'] = resolveProviderConfig().imagineArt,
): GenerationConfig => {
  return {
    models: [
      {
        id: 'imagineart-image',
        name: 'ImagineArt',
        fields: ['upload'],
        handler: async (prompt: string, options) => {
          const imageData = await generateImage(prompt, { ...options, providerConfig })
          const extension = getImagineArtFileExtension(imageData.outputMimeType)
          return {
            data: {
              alt: imageData.alt,
            },
            file: {
              name: `image_${generateFileNameByPrompt(imageData.alt || prompt)}.${extension}`,
              data: imageData.buffer,
              mimetype: imageData.outputMimeType,
              size: imageData.buffer.byteLength,
            } as File,
          }
        },
        output: 'image',
        settings: {
          name: 'imagineart-image-settings',
          type: 'group',
          admin: {
            condition(data) {
              return data['model-id'] === 'imagineart-image'
            },
          },
          fields: [
            {
              name: 'model',
              type: 'select',
              defaultValue: 'imagineart-2.0',
              label: 'Model',
              options: [...IMAGINEART_IMAGE_MODELS],
            },
            {
              name: 'aspectRatio',
              type: 'select',
              defaultValue: '1:1',
              label: 'Aspect Ratio',
              options: [...IMAGINEART_ASPECT_RATIOS],
            },
          ],
          label: 'ImagineArt Settings',
        },
      },
    ],
    provider: 'ImagineArt',
  }
}

export const ImagineArtConfig: GenerationConfig = createImagineArtConfig()
