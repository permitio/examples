import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { notFound } from '#backend/errors';
import type { Store } from '#backend/database';
import { parseNewMeal } from '#backend/validate';

export const getMeals =
  (store: Store): RequestHandler =>
  (_req, res) => {
    res.json({ success: true, data: store.read().meals });
  };

/** Adds a meal to the menu, with the signed-in vendor as its vendor. */
export const createMeal =
  (store: Store): RequestHandler =>
  (req, res) => {
    const { uid, name } = res.locals.user;
    const meal = { id: randomUUID(), ...parseNewMeal(req.body), vendor: uid, vendorName: name };
    store.update((data) => data.meals.unshift(meal));
    res.status(201).json({ success: true, data: meal, message: `${meal.name} created` });
  };

export const removeMeal =
  (store: Store): RequestHandler =>
  (req, res) => {
    const id = String(req.params['id']);
    store.update((data) => {
      const index = data.meals.findIndex((meal) => meal.id === id);
      if (index === -1) throw notFound(`Meal ${id} not found.`);
      data.meals.splice(index, 1);
    });
    res.json({ success: true, data: { id }, message: 'Meal deleted' });
  };
