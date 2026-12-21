import { describe, expect, it, vi } from 'vitest';
import { ClassificationError } from '#src/classification';
import { AccessClassifier, buildSchema, type ResponsesClient } from '#src/classifier';

/** An OpenAI client whose Responses API answers with `outputText`. */
function fakeOpenAI(outputText: string) {
  const create = vi.fn<ResponsesClient['responses']['create']>(async () => ({
    output_text: outputText,
  }));
  return { client: { responses: { create } } satisfies ResponsesClient, create };
}

const hotelAnswer = JSON.stringify({
  resourceType: 'HotelType',
  resourceKey: 'hilton-budapest',
  attributes: { rateType: 'IATA' },
  action: 'read',
});

describe('AccessClassifier', () => {
  it('sends the prompt with the instructions and a strict schema, and returns the answer', async () => {
    const { client, create } = fakeOpenAI(hotelAnswer);
    const classifier = new AccessClassifier(client, 'gpt-6-luna', 'HotelType', ['rateType']);
    const result = await classifier.classify('Give me the IATA rate for Hilton Budapest tonight');

    expect(result).toEqual({
      resourceType: 'HotelType',
      resourceKey: 'hilton-budapest',
      attributes: { rateType: 'IATA' },
      action: 'read',
    });
    const body = create.mock.calls[0]?.[0];
    expect(body).toMatchObject({
      model: 'gpt-6-luna',
      input: 'Give me the IATA rate for Hilton Budapest tonight',
      text: { format: { type: 'json_schema', name: 'access_request', strict: true } },
    });
    expect(body?.instructions).toContain('Classify every request as resource type: HotelType');
    expect(body?.instructions).toContain(
      'When the request does not name a rate type, use "public".',
    );
  });

  it('lets the model choose among every resource type when none is given', async () => {
    const answer = {
      resourceType: 'FinancialAdvice',
      resourceKey: 'x',
      attributes: {},
      action: 'read',
    };
    const { client, create } = fakeOpenAI(JSON.stringify(answer));
    const result = await new AccessClassifier(client, 'm').classify('How should I invest?');
    expect(result.resourceType).toBe('FinancialAdvice');
    expect(create.mock.calls[0]?.[0].instructions).toContain('Return an empty attributes object.');
  });

  it('reports an answer that is not JSON, such as an empty one from a refusal', async () => {
    const { client } = fakeOpenAI('');
    const classify = new AccessClassifier(client, 'm', 'HotelType', ['rateType']).classify('hi');
    await expect(classify).rejects.toThrow(
      new ClassificationError('The model did not answer with JSON: ""'),
    );
  });

  it('reports an answer outside the values this example checks', async () => {
    const answer = {
      resourceType: 'HotelType',
      resourceKey: 'x',
      attributes: { rateType: 'VIP' },
      action: 'read',
    };
    const { client } = fakeOpenAI(JSON.stringify(answer));
    const classify = new AccessClassifier(client, 'm', 'HotelType', ['rateType']).classify('hi');
    await expect(classify).rejects.toThrow('rateType must be one of IATA, premium, public');
  });

  it('passes an OpenAI error on', async () => {
    const { client, create } = fakeOpenAI(hotelAnswer);
    create.mockRejectedValueOnce(new Error('401 Incorrect API key provided'));
    const classify = new AccessClassifier(client, 'm').classify('hi');
    await expect(classify).rejects.toThrow('401 Incorrect API key provided');
  });
});

describe('buildSchema', () => {
  it('allows only the fixed resource type and the rate types for a hotel classifier', () => {
    expect(buildSchema('HotelType', ['rateType'])).toEqual({
      type: 'object',
      properties: {
        resourceType: { type: 'string', enum: ['HotelType'] },
        resourceKey: { type: 'string' },
        attributes: {
          type: 'object',
          properties: { rateType: { type: 'string', enum: ['IATA', 'premium', 'public'] } },
          required: ['rateType'],
          additionalProperties: false,
        },
        action: { type: 'string', enum: ['read'] },
      },
      required: ['resourceType', 'resourceKey', 'attributes', 'action'],
      additionalProperties: false,
    });
  });

  it('allows every resource type and no attributes for a classifier without a type', () => {
    const schema = buildSchema(undefined, []) as {
      properties: { resourceType: unknown; attributes: unknown };
    };
    expect(schema.properties.resourceType).toEqual({
      type: 'string',
      enum: ['HotelType', 'FinancialData', 'FinancialAdvice'],
    });
    expect(schema.properties.attributes).toEqual({
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    });
  });
});
