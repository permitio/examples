import OpenAI from 'openai';
import { AccessClassifier } from '#src/classifier';
import type { AppConfig } from '#src/config';
import { KeywordClassifier } from '#src/keyword-classifier';
import type { Classifiers } from '#src/scenarios';

/**
 * The hotel classifier is fixed to `HotelType` and fills in `rateType`; the finance classifier
 * picks the resource type from the prompt. Without an OpenAI key, keyword rules stand in for both.
 */
export function chooseClassifiers(config: Pick<AppConfig, 'openaiApiKey' | 'openaiModel'>): {
  classifiers: Classifiers;
  description: string;
} {
  if (config.openaiApiKey === undefined)
    return {
      classifiers: {
        hotel: new KeywordClassifier('hotel'),
        finance: new KeywordClassifier('finance'),
      },
      description:
        'OPENAI_API_KEY is not set: keyword rules classify the prompts instead of OpenAI',
    };
  const client = new OpenAI({ apiKey: config.openaiApiKey });
  return {
    classifiers: {
      hotel: new AccessClassifier(client, config.openaiModel, 'HotelType', ['rateType']),
      finance: new AccessClassifier(client, config.openaiModel),
    },
    description: `OpenAI's ${config.openaiModel} classifies the prompts`,
  };
}
