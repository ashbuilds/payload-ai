import { generateText } from 'ai'
import { afterEach, expect, it, vi } from 'vitest'

import { systemGenerate } from '../systemGenerate.js'

vi.mock('ai', () => ({ generateText: vi.fn().mockResolvedValue({ text: 'result' }) }))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

it.each([
  [undefined, 'claude-sonnet-4-6'],
  ['https://api.anthropic.com/v1', 'claude-sonnet-4-6'],
  ['https://gateway.example/v1', 'claude-3-5-sonnet-latest'],
])('preserves seeding default for endpoint %s', async (baseURL, expected) => {
  vi.stubEnv('OPENAI_API_KEY', '')
  await systemGenerate({ prompt: 'test', system: 'test' }, undefined, {
    anthropic: { apiKey: 'test', baseURL },
  })
  expect(generateText).toHaveBeenCalledWith(
    expect.objectContaining({ model: expect.objectContaining({ modelId: expected }) }),
  )
})

it.each([undefined, 'https://api.openai.com/v1'])(
  'uses Luna for native OpenAI seeding (%s)',
  async (baseURL) => {
    await systemGenerate({ prompt: 'test', system: 'test' }, undefined, {
      openai: { apiKey: 'test', baseURL },
    })
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: expect.objectContaining({ modelId: 'gpt-6-luna' }),
        providerOptions: { openai: { forceReasoning: true, reasoningEffort: 'none' } },
      }),
    )
  },
)

it('preserves custom OpenAI gateway seeding without reasoning parameters', async () => {
  await systemGenerate({ prompt: 'test', system: 'test' }, undefined, {
    openai: { apiKey: 'test', baseURL: 'https://gateway.example/v1' },
  })
  expect(generateText).toHaveBeenCalledWith({
    model: expect.objectContaining({ modelId: 'gpt-4o-mini' }),
    prompt: 'test',
    system: 'test',
  })
})

it('retains the explicit generateText override', async () => {
  const override = vi.fn().mockResolvedValue('custom')
  expect(await systemGenerate({ prompt: 'p', system: 's' }, override)).toBe('custom')
  expect(generateText).not.toHaveBeenCalled()
})
