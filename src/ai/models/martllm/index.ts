import type { File } from 'payload'

import type { GenerationConfig } from '../../../types.js'
import type { ResolvedProviderConfig } from '../../providers/resolveProviderConfig.js'

import { resolveProviderConfig } from '../../providers/resolveProviderConfig.js'
import { generateFileNameByPrompt } from '../../utils/generateFileNameByPrompt.js'
import {
  generateImage,
  getMartLLMFileExtension,
  MARTLLM_IMAGE_MODELS,
  MARTLLM_IMAGE_SIZES,
} from './generateImage.js'

export const createMartLLMConfig = (
  providerConfig: ResolvedProviderConfig['martllm'] = resolveProviderConfig().martllm,
): GenerationConfig => {
  return {
    models: [
      {
        id: 'martllm-image',
        name: 'MartLLM',
        fields: ['upload'],
        handler: async (prompt: string, options) => {
          const imageData = await generateImage(prompt, { ...options, providerConfig })
          const extension = getMartLLMFileExtension(imageData.outputMimeType)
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
          name: 'martllm-image-settings',
          type: 'group',
          admin: {
            condition(data) {
              return data['model-id'] === 'martllm-image'
            },
          },
          fields: [
            {
              name: 'model',
              type: 'select',
              defaultValue: 'google/nano-banana-2',
              label: 'Model',
              options: MARTLLM_IMAGE_MODELS.map((option) => ({ ...option })),
            },
            {
              name: 'size',
              type: 'select',
              defaultValue: '1024x1024',
              label: 'Size',
              options: [...MARTLLM_IMAGE_SIZES],
            },
          ],
          label: 'MartLLM Settings',
        },
      },
    ],
    provider: 'MartLLM',
  }
}

export const MartLLMConfig: GenerationConfig = createMartLLMConfig()
