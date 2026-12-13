import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { notFound } from '#backend/errors';
import { callerOf } from '#backend/permissions';
import type { Store } from '#backend/store';
import { parseNewMeal } from '#backend/validate';

export function mealRoutes(store: Store): Router {
  const router = Router();

  router.get('/meals', (_req, res) => {
    res.json({ success: true, data: store.read().meals });
  });

  router.post('/meals', (req, res) => {
    const meal = { id: randomUUID(), ...parseNewMeal(req.body), vendor: callerOf(req) };
    store.update((data) => data.meals.unshift(meal));
    res.status(201).json({ success: true, data: meal, message: `${meal.name} created` });
  });

  router.delete('/meal/:id', (req, res) => {
    const { id } = req.params;
    store.update((data) => {
      const index = data.meals.findIndex((meal) => meal.id === id);
      if (index === -1) throw notFound(`Meal ${id} not found`);
      data.meals.splice(index, 1);
    });
    res.json({ success: true, data: { id }, message: 'Meal deleted' });
  });

  return router;
}
