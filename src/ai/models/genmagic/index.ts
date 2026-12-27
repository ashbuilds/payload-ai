import type { File } from 'payload'

import type { GenerationConfig } from '../../../types.js'
import type { ResolvedProviderConfig } from '../../providers/resolveProviderConfig.js'

import { resolveProviderConfig } from '../../providers/resolveProviderConfig.js'
import { generateFileNameByPrompt } from '../../utils/generateFileNameByPrompt.js'
import {
  generateImage,
  GENMAGIC_IMAGE_MODELS,
  GENMAGIC_IMAGE_SIZES,
  GENMAGIC_OUTPUT_FORMATS,
  getGenMagicFileExtension,
} from './generateImage.js'

export const createGenMagicConfig = (
  providerConfig: ResolvedProviderConfig['genmagic'] = resolveProviderConfig().genmagic,
): GenerationConfig => {
  return {
    models: [
      {
        id: 'genmagic-image',
        name: 'GenMagic',
        fields: ['upload'],
        handler: async (prompt: string, options) => {
          const imageData = await generateImage(prompt, { ...options, providerConfig })
          const extension = getGenMagicFileExtension(imageData.outputMimeType)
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
          name: 'genmagic-image-settings',
          type: 'group',
          admin: {
            condition(data) {
              return data['model-id'] === 'genmagic-image'
            },
          },
          fields: [
            {
              name: 'model',
              type: 'select',
              defaultValue: 'google/gemini-nano-banana-3',
              label: 'Model',
              options: [...GENMAGIC_IMAGE_MODELS],
            },
            {
              name: 'size',
              type: 'select',
              defaultValue: '1024x1024',
              label: 'Size',
              options: [...GENMAGIC_IMAGE_SIZES],
            },
            {
              name: 'outputFormat',
              type: 'select',
              defaultValue: 'png',
              label: 'Output Format',
              options: [...GENMAGIC_OUTPUT_FORMATS],
            },
          ],
          label: 'GenMagic Settings',
        },
      },
    ],
    provider: 'GenMagic',
  }
}

export const GenMagicConfig: GenerationConfig = createGenMagicConfig()
