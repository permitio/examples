import { describe, expect, it, vi } from 'vitest';
import { chooseClassifiers } from '#src/choose-classifiers';
import { AccessClassifier } from '#src/classifier';
import { KeywordClassifier } from '#src/keyword-classifier';
import { runScenarios, SCENARIOS } from '#src/scenarios';
import { demoRoles, fakePermit } from '#test/fake-permit';

const keywordClassifiers = () =>
  chooseClassifiers({ openaiApiKey: undefined, openaiModel: 'unused' }).classifiers;

describe('runScenarios', () => {
  it('reaches the decisions the tutorial shows', async () => {
    const log = vi.fn();
    const results = await runScenarios(SCENARIOS, keywordClassifiers(), fakePermit(), log);
    expect(results).toEqual([true, false, true, true, false]);
    const lines = log.mock.calls.map(([line]) => String(line));
    expect(lines).toContain('\n=== Viewer asks for investment advice ===');
    expect(lines).toContain(
      'Classification: {"resourceType":"HotelType","resourceKey":"hotel","attributes":{"rateType":"IATA"},"action":"read"}',
    );
    expect(lines).toContain('  Access denied: the user is not authorized for financial advice');
    expect(lines.filter((l) => l.startsWith('Result: '))).toEqual([
      'Result: ALLOWED',
      'Result: DENIED',
      'Result: ALLOWED',
      'Result: ALLOWED',
      'Result: DENIED',
    ]);
  });

  it('allows the advice once regular_user_2 also holds ai_advisor, with no code change', async () => {
    const roles = demoRoles();
    roles.set('regular_user_2', ['viewer', 'ai_advisor']);
    const results = await runScenarios(SCENARIOS, keywordClassifiers(), fakePermit(roles), vi.fn());
    expect(results).toEqual([true, false, true, true, true]);
  });

  it('denies every scenario of a user Permit does not know', async () => {
    const results = await runScenarios(
      SCENARIOS,
      keywordClassifiers(),
      fakePermit(new Map()),
      vi.fn(),
    );
    expect(results).toEqual([false, false, false, false, false]);
  });

  it('stops at a classification that fails, before asking Permit', async () => {
    const permit = fakePermit();
    const failing = { classify: vi.fn(async () => Promise.reject(new Error('rate limited'))) };
    const run = runScenarios(
      SCENARIOS,
      { ...keywordClassifiers(), hotel: failing },
      permit,
      vi.fn(),
    );
    await expect(run).rejects.toThrow('rate limited');
    expect(permit.check).not.toHaveBeenCalled();
  });

  it('stops at a permission check that fails instead of reporting a denial', async () => {
    const permit = fakePermit();
    permit.check.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:7766'));
    const log = vi.fn();
    await expect(runScenarios(SCENARIOS, keywordClassifiers(), permit, log)).rejects.toThrow(
      'ECONNREFUSED',
    );
    expect(log).not.toHaveBeenCalledWith('Result: DENIED');
  });
});

describe('chooseClassifiers', () => {
  it('uses keyword rules when OPENAI_API_KEY is not set, and says so', () => {
    const { classifiers, description } = chooseClassifiers({
      openaiApiKey: undefined,
      openaiModel: 'gpt-6-luna',
    });
    expect(classifiers.hotel).toBeInstanceOf(KeywordClassifier);
    expect(classifiers.finance).toBeInstanceOf(KeywordClassifier);
    expect(description).toContain('OPENAI_API_KEY is not set');
  });

  it('uses OpenAI with the configured model when there is a key', () => {
    const { classifiers, description } = chooseClassifiers({
      openaiApiKey: 'sk-test',
      openaiModel: 'gpt-6-luna',
    });
    expect(classifiers.hotel).toBeInstanceOf(AccessClassifier);
    expect(classifiers.finance).toBeInstanceOf(AccessClassifier);
    expect(description).toBe("OpenAI's gpt-6-luna classifies the prompts");
    // The hotel classifier is fixed to HotelType; the finance one lets the model choose.
    expect((classifiers.hotel as AccessClassifier).instructions).toContain(
      'Classify every request as resource type: HotelType',
    );
    expect((classifiers.finance as AccessClassifier).instructions).toContain(
      'Choose the resource type from the request',
    );
  });
});
