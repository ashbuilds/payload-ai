import { afterEach, describe, expect, it, vi } from 'vitest'

import { resolveProviderConfig } from '../../../providers/resolveProviderConfig.js'
import { systemGenerate } from '../../../utils/systemGenerate.js'
import { createOpenAIConfig } from '../index.js'

const providers = { openai: { apiKey: 'fixture-only', baseURL: 'https://api.openai.com/v1' } }
const usage = { input_tokens: 10, output_tokens: 5 }
const item = { id: 'msg_fixture', type: 'message' }

const assertRequest = (fetchMock: ReturnType<typeof vi.fn>, structured: boolean) => {
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0]
  expect(url).toBe('https://api.openai.com/v1/responses')
  const body = JSON.parse(init.body)
  expect(body).toMatchObject({ model: 'gpt-6-luna', reasoning: { effort: 'none' } })
  expect(body).not.toHaveProperty('temperature')
  expect(body).not.toHaveProperty('top_p')
  expect(body.input[0].role).toBe('developer')
  if (structured) {
    expect(body.text.format).toMatchObject({ type: 'json_schema', strict: true })
    expect(body.stream).toBe(true)
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('OpenAI GPT-6 Luna request transport', () => {
  it('uses the installed Responses SDK to seed prompts without unsupported parameters', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        id: 'resp_fixture',
        created_at: 1,
        model: 'gpt-6-luna',
        output: [
          {
            ...item,
            content: [{ type: 'output_text', annotations: [], text: 'ready' }],
            role: 'assistant',
          },
        ],
        usage,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      systemGenerate({ prompt: 'fixture', system: 'Return text' }, undefined, providers),
    ).resolves.toBe('ready')
    assertRequest(fetchMock, false)
  })

  it.each([
    ['Oai-text', 'gpt-4o-mini-2024-07-18'],
    ['Oai-object', 'gpt-4.1'],
  ])('streams structured output using the migrated model for %s', async (id, savedModel) => {
    const events = [
      {
        type: 'response.created',
        response: { id: 'resp_fixture', created_at: 1, model: 'gpt-6-luna' },
      },
      { type: 'response.output_item.added', item, output_index: 0 },
      { type: 'response.output_text.delta', delta: '{"text":"ready"}', item_id: item.id },
      { type: 'response.output_item.done', item, output_index: 0 },
      { type: 'response.completed', response: { usage } },
    ]
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const model = createOpenAIConfig(resolveProviderConfig(providers).openai).models.find(
      (model) => model.id === id,
    )!
    const response = await model.handler!('Example', {
      maxTokens: 100,
      model: savedModel,
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
      system: 'Return a structured response',
      temperature: 0.7,
    })
    expect(JSON.parse(await response.text())).toEqual({ text: 'ready' })
    assertRequest(fetchMock, true)
  })
})
