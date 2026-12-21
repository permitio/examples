import type OpenAI from 'openai';
import {
  ATTRIBUTE_VALUES,
  type AttributeKey,
  type Classification,
  ClassificationError,
  type Classifier,
  parseClassification,
} from '#src/classification';
import { ACTION, RESOURCE_TYPES, type ResourceType } from '#src/policy';

/** The part of the OpenAI client the classifier calls. Tests replace it. */
export interface ResponsesClient {
  responses: {
    create(
      body: OpenAI.Responses.ResponseCreateParamsNonStreaming,
    ): Promise<Pick<OpenAI.Responses.Response, 'output_text'>>;
  };
}

/**
 * Turns a free-text prompt into an access request with an OpenAI model. Give it a resource type
 * when every prompt it sees is about that type, and the attributes it should fill in; leave the
 * resource type out to let the model choose it, as the financial classifier does.
 */
export class AccessClassifier implements Classifier {
  readonly instructions: string;
  readonly schema: Record<string, unknown>;
  readonly #client: ResponsesClient;
  readonly #model: string;

  constructor(
    client: ResponsesClient,
    model: string,
    resourceType?: ResourceType,
    attributes: readonly AttributeKey[] = [],
  ) {
    this.#client = client;
    this.#model = model;
    this.instructions = buildInstructions(resourceType, attributes);
    this.schema = buildSchema(resourceType, attributes);
  }

  async classify(prompt: string): Promise<Classification> {
    // OpenAI call: the model answers with JSON that the schema below constrains (Structured
    // Outputs), so the answer always parses.
    const response = await this.#client.responses.create({
      model: this.#model,
      instructions: this.instructions,
      input: prompt,
      text: {
        format: { type: 'json_schema', name: 'access_request', strict: true, schema: this.schema },
      },
    });
    let answer: unknown;
    try {
      answer = JSON.parse(response.output_text);
    } catch {
      throw new ClassificationError(
        `The model did not answer with JSON: ${JSON.stringify(response.output_text.slice(0, 200))}`,
      );
    }
    return parseClassification(answer);
  }
}

/**
 * The system prompt. A prompt that names no rate type gets the least privileged one, `public`: the
 * PDP decides on whatever the classifier returns, so a wrong guess must not open a premium rate.
 */
export function buildInstructions(
  resourceType: ResourceType | undefined,
  attributes: readonly AttributeKey[],
): string {
  const resourceLine = resourceType
    ? `Classify every request as resource type: ${resourceType}`
    : `Choose the resource type from the request: ${RESOURCE_TYPES.join(', ')}.`;
  const attributeLine = attributes.length
    ? `Fill in these attributes: ${attributes.join(', ')}`
    : 'Return an empty attributes object.';
  return `You are a request classifier that maps a user request to an access request.

${resourceLine}
${attributeLine}

Rules:
- For HotelType, rateType is one of "IATA", "premium", or "public".
- When the request does not name a rate type, use "public".
- Use FinancialAdvice when the request asks for a recommendation, guidance, or a strategy.
- Use FinancialData when the request asks for a current value, a statistic, or a status.
- resourceKey is a short lowercase identifier of what the request is about, such as hilton-budapest.

Examples:
"Show me IATA rates" -> HotelType with rateType "IATA"
"What's the price?" -> HotelType with rateType "public"
"How should I invest?" -> FinancialAdvice
"Show my portfolio value" -> FinancialData`;
}

/** The JSON Schema the model's answer must follow: only the values this classifier may return. */
export function buildSchema(
  resourceType: ResourceType | undefined,
  attributes: readonly AttributeKey[],
): Record<string, unknown> {
  const properties = Object.fromEntries(
    attributes.map((key) => [key, { type: 'string', enum: ATTRIBUTE_VALUES[key] }]),
  );
  return {
    type: 'object',
    properties: {
      resourceType: { type: 'string', enum: resourceType ? [resourceType] : RESOURCE_TYPES },
      resourceKey: { type: 'string' },
      attributes: {
        type: 'object',
        properties,
        required: [...attributes],
        additionalProperties: false,
      },
      action: { type: 'string', enum: [ACTION] },
    },
    required: ['resourceType', 'resourceKey', 'attributes', 'action'],
    additionalProperties: false,
  };
}
