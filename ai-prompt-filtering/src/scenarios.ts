import type { Classifier } from '#src/classification';
import { checkAccess, type Log, type PermitCheck } from '#src/permit';

export interface Scenario {
  description: string;
  domain: 'hotel' | 'finance';
  userId: string;
  prompt: string;
}

/** The five prompts the tutorial runs, each checked for one test user. */
export const SCENARIOS: readonly Scenario[] = [
  {
    description: 'IATA agent asks for an IATA rate',
    domain: 'hotel',
    userId: 'iata_agent_1',
    prompt: 'Give me the IATA rate for Hilton Budapest tonight',
  },
  {
    description: 'Viewer asks for an IATA rate',
    domain: 'hotel',
    userId: 'regular_user_1',
    prompt: 'Show me IATA rates for Marriott',
  },
  {
    description: 'Premium user asks for a premium rate',
    domain: 'hotel',
    userId: 'premium_user_001',
    prompt: 'Show me the premium rate for Hilton Budapest',
  },
  {
    description: 'Viewer asks for a portfolio value',
    domain: 'finance',
    userId: 'regular_user_1',
    prompt: 'Show me my current portfolio value',
  },
  {
    description: 'Viewer asks for investment advice',
    domain: 'finance',
    userId: 'regular_user_2',
    prompt: 'How should I diversify my investments?',
  },
];

export type Classifiers = Record<Scenario['domain'], Classifier>;

/** Classifies each scenario's prompt, checks it with Permit, and logs the decision. */
export async function runScenarios(
  scenarios: readonly Scenario[],
  classifiers: Classifiers,
  permit: PermitCheck,
  log: Log,
): Promise<boolean[]> {
  const results: boolean[] = [];
  for (const scenario of scenarios) {
    log(`\n=== ${scenario.description} ===`);
    const classification = await classifiers[scenario.domain].classify(scenario.prompt);
    log(`Classification: ${JSON.stringify(classification)}`);
    const allowed = await checkAccess(permit, scenario.userId, classification, log);
    log(`Result: ${allowed ? 'ALLOWED' : 'DENIED'}`);
    results.push(allowed);
  }
  return results;
}
