import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveProviderConfig } from '../../../providers/resolveProviderConfig.js'
import { generateObject } from '../../generateObject.js'
import { createOpenAIConfig } from '../index.js'
import {
  getDefaultOpenAITextModel,
  getOpenAITextModelOptions,
  OPENAI_TEXT_MODEL_REPLACEMENTS,
  resolveOpenAITextModel,
} from '../textModel.js'

vi.mock('../../generateObject.js', () => ({ generateObject: vi.fn() }))

beforeEach(() => vi.clearAllMocks())

describe('OpenAI text model migration', () => {
  it.each(Object.entries(OPENAI_TEXT_MODEL_REPLACEMENTS))(
    'resolves %s to %s',
    (model, replacement) => {
      expect(resolveOpenAITextModel(model)).toBe(replacement)
      expect(resolveOpenAITextModel(model, 'https://api.openai.com/v1/')).toBe(replacement)
    },
  )

  it.each(['gpt-6-luna', 'gpt-5.6-sol', 'gpt-4.1-nano', 'custom-model', 'toString'])(
    'preserves explicit or unknown model %s',
    (model) => expect(resolveOpenAITextModel(model)).toBe(model),
  )

  it.each([
    'https://gateway.example/v1',
    'https://api.openai.com.example/v1',
    'http://api.openai.com/v1',
  ])('does not rewrite IDs for custom endpoint %s', (baseURL) => {
    expect(resolveOpenAITextModel('gpt-5', baseURL)).toBe('gpt-5')
    expect(resolveOpenAITextModel('gpt-4o-mini', baseURL)).toBe('gpt-4o-mini')
    expect(getDefaultOpenAITextModel(baseURL)).toBe('gpt-4o-mini')
    expect(getOpenAITextModelOptions(baseURL)).toContainEqual({ label: 'gpt-5', value: 'gpt-5' })
  })

  it.each(['Oai-text', 'Oai-object'])(
    'migrates saved values in the %s handler and picker',
    async (id) => {
      const provider = resolveProviderConfig({
        openai: { apiKey: 'test', baseURL: 'https://api.openai.com/v1' },
      }).openai
      const model = createOpenAIConfig(provider).models.find((model) => model.id === id)!
      await model.handler!('Example', {
        maxTokens: 100,
        model: 'gpt-4o-mini-2024-07-18',
        temperature: 0.7,
      })
      expect(generateObject).toHaveBeenCalledWith(
        'Example',
        expect.objectContaining({
          maxTokens: 100,
          omitTemperature: true,
          providerOptions: {
            openai: {
              forceReasoning: true,
              reasoningEffort: 'none',
              strictJsonSchema: true,
              structuredOutputs: true,
            },
          },
        }),
        expect.objectContaining({ modelId: 'gpt-6-luna' }),
      )
      const field = model.settings?.fields.find(
        (field) => 'name' in field && field.name === 'model',
      )
      expect(model.settings?.fields).toContainEqual(
        expect.objectContaining({
          fields: expect.arrayContaining([
            expect.objectContaining({ name: 'temperature', admin: { hidden: true } }),
          ]),
        }),
      )
      expect(field).toMatchObject({
        type: 'text',
        admin: {
          components: {
            Field: {
              clientProps: {
                fallbackOptions: getOpenAITextModelOptions(provider.baseURL),
                provider: 'openai',
              },
            },
          },
        },
        defaultValue: 'gpt-6-luna',
      })
    },
  )

  it.each(['Oai-text', 'Oai-object'])('preserves custom endpoint selections in %s', async (id) => {
    const provider = resolveProviderConfig({
      openai: { apiKey: 'test', baseURL: 'https://gateway.example/v1' },
    }).openai
    const model = createOpenAIConfig(provider).models.find((model) => model.id === id)!
    await model.handler!('Example', { model: 'gpt-4o-mini', temperature: 0.5 })
    expect(generateObject).toHaveBeenCalledWith(
      'Example',
      expect.objectContaining({
        omitTemperature: false,
        providerOptions: { openai: { strictJsonSchema: true, structuredOutputs: true } },
        temperature: 0.5,
      }),
      expect.objectContaining({ modelId: 'gpt-4o-mini' }),
    )
    expect(model.settings?.fields).toContainEqual(
      expect.objectContaining({
        fields: expect.arrayContaining([
          expect.objectContaining({ name: 'temperature', admin: { hidden: false } }),
        ]),
      }),
    )
    expect(
      model.settings?.fields.find((field) => 'name' in field && field.name === 'model'),
    ).toMatchObject({
      defaultValue: id === 'Oai-text' ? 'gpt-4o-mini' : 'gpt-4o',
    })
  })
})
