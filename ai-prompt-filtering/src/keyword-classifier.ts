import type { Classification, Classifier } from '#src/classification';
import { ACTION, type RateType } from '#src/policy';

/** Words that make a financial prompt a request for advice rather than for data. */
const ADVICE = /\b(should|advice|advise|recommend\w*|strateg\w*|diversify|rebalance|invest)\b/i;

/**
 * The stand-in for OpenAI when OPENAI_API_KEY is not set, so the example runs without an OpenAI
 * account. It knows a few words, enough for the demo prompts, and nothing else: it is what prompt
 * filtering replaces, not a way to do it.
 */
export class KeywordClassifier implements Classifier {
  readonly #domain: 'hotel' | 'finance';

  constructor(domain: 'hotel' | 'finance') {
    this.#domain = domain;
  }

  async classify(prompt: string): Promise<Classification> {
    if (this.#domain === 'finance') {
      const resourceType = ADVICE.test(prompt) ? 'FinancialAdvice' : 'FinancialData';
      return { resourceType, resourceKey: 'portfolio', attributes: {}, action: ACTION };
    }
    let rateType: RateType = 'public';
    if (/\biata\b/i.test(prompt)) rateType = 'IATA';
    else if (/\bpremium\b/i.test(prompt)) rateType = 'premium';
    return {
      resourceType: 'HotelType',
      resourceKey: 'hotel',
      attributes: { rateType },
      action: ACTION,
    };
  }
}
