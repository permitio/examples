import { ACTION, RATE_TYPES, type RateType, RESOURCE_TYPES, type ResourceType } from '#src/policy';

/** A prompt turned into an access request: what `checkAccess` sends to `permit.check()`. */
export interface Classification {
  resourceType: ResourceType;
  /** Any identifier the classifier picks, such as `hilton-budapest`. The policy never reads it. */
  resourceKey: string;
  /** Empty for the financial resource types. */
  attributes: { rateType?: RateType };
  action: typeof ACTION;
}

/** The attributes a classifier can be asked to fill in, with the values each may take. */
export const ATTRIBUTE_VALUES = { rateType: RATE_TYPES } as const;
export type AttributeKey = keyof typeof ATTRIBUTE_VALUES;

/** Turns prompts into access requests. */
export interface Classifier {
  classify(prompt: string): Promise<Classification>;
}

/** A classifier answer that is not a classification this example can check. */
export class ClassificationError extends Error {
  override name = 'ClassificationError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

/**
 * Checks a classifier's answer against the shape and the values this example knows, so a model that
 * answers outside them is reported instead of being sent to Permit.
 */
export function parseClassification(value: unknown): Classification {
  const fail = (reason: string) =>
    new ClassificationError(`Unexpected classification ${JSON.stringify(value)}: ${reason}`);
  if (!isRecord(value)) throw fail('expected an object');
  const { resourceType, resourceKey, attributes, action } = value;
  if (!oneOf(RESOURCE_TYPES, resourceType))
    throw fail(`resourceType must be one of ${RESOURCE_TYPES.join(', ')}`);
  if (typeof resourceKey !== 'string' || resourceKey === '')
    throw fail('resourceKey must be a non-empty string');
  if (action !== ACTION) throw fail(`action must be ${ACTION}`);
  if (!isRecord(attributes)) throw fail('attributes must be an object');
  const { rateType, ...others } = attributes;
  const unknown = Object.keys(others);
  if (unknown.length > 0) throw fail(`unknown attributes ${unknown.join(', ')}`);
  if (rateType === undefined) {
    if (resourceType === 'HotelType') throw fail('a HotelType needs a rateType');
    return { resourceType, resourceKey, attributes: {}, action };
  }
  if (!oneOf(RATE_TYPES, rateType)) throw fail(`rateType must be one of ${RATE_TYPES.join(', ')}`);
  if (resourceType !== 'HotelType') throw fail(`a ${resourceType} has no rateType`);
  return { resourceType, resourceKey, attributes: { rateType }, action };
}
