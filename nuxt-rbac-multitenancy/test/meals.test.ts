import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Meal } from '#shared/types';
import { MAX_MEALS_PER_CITY, readDatabase } from '#server/utils/database';
import { useTestData } from '#test/fakes';
import { testServer } from '#test/server';

const permit = await vi.hoisted(async () => (await import('#test/fake-permit')).fakePermit());
vi.mock('#server/utils/permit', () => ({ permit }));

const server = testServer();
const vendor = { user: 'vendor1', city: 'california' };
const cityMeals = (city: string) => readDatabase().meals.filter((meal) => meal.city === city);

beforeEach(() => {
  vi.resetAllMocks();
  useTestData();
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /meals', () => {
  it("returns only the caller's city's menu", async () => {
    const reply = await server.get<Meal[]>('/meals', { user: 'customer2', city: 'washington' });

    expect(reply.status).toBe(200);
    expect(reply.body.map((meal) => meal.id)).toEqual(['clam-chowder', 'salmon-dinner']);
  });
});

describe('POST /meals', () => {
  it("adds the meal to the caller's city, sold by the caller", async () => {
    const reply = await server.post<{ id: string }>(
      '/meals',
      { name: ' Burrito bowl ', price: '75' },
      vendor,
    );

    expect(reply.status).toBe(201);
    expect(cityMeals('california')[0]).toEqual({
      id: reply.body.id,
      name: 'Burrito bowl',
      price: 75,
      vendor: 'vendor1',
      city: 'california',
    });
    expect(cityMeals('washington')).toHaveLength(2);
  });

  it.each([
    [{ name: 'ab', price: 10 }, 'name must be 3 to 60 characters.'],
    [{ name: 'Burrito bowl', price: 0 }, 'price must be a number greater than zero.'],
    [{ name: 'Burrito bowl', price: 'cheap' }, 'price must be a number greater than zero.'],
    [['Burrito bowl', 10], 'Send a JSON object.'],
  ])('answers 400 for %j', async (body, message) => {
    const reply = await server.post('/meals', body, vendor);

    expect(reply).toMatchObject({ status: 400, body: { message } });
    expect(cityMeals('california')).toHaveLength(2);
  });

  it(`keeps the newest ${MAX_MEALS_PER_CITY} meals of a city, and the other city's`, async () => {
    for (let n = 1; n <= MAX_MEALS_PER_CITY; n++) {
      await server.post('/meals', { name: `Meal ${n}`, price: n }, vendor);
    }

    const names = cityMeals('california').map((meal) => meal.name);
    expect(names).toHaveLength(MAX_MEALS_PER_CITY);
    expect(names[0]).toBe(`Meal ${MAX_MEALS_PER_CITY}`);
    expect(names).not.toContain('Margherita pizza');
    expect(cityMeals('washington')).toHaveLength(2);
  });
});

describe('DELETE /meal/:id', () => {
  it('removes only that meal', async () => {
    const reply = await server.delete('/meal/margherita-pizza', undefined, vendor);

    expect(reply).toMatchObject({
      status: 200,
      body: { message: 'Margherita pizza removed from the menu' },
    });
    expect(readDatabase().meals.map((meal) => meal.id)).toEqual([
      'pepperoni-pizza',
      'clam-chowder',
      'salmon-dinner',
    ]);
  });

  it('answers 404 for a meal in another city, and leaves it alone', async () => {
    const reply = await server.delete('/meal/clam-chowder', undefined, vendor);

    expect(reply).toMatchObject({
      status: 404,
      body: { message: 'Meal clam-chowder not found in california' },
    });
    expect(cityMeals('washington')).toHaveLength(2);
  });
});
