import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { notFound } from '#server/errors';
import { callerOf, checkPermission } from '#server/permissions';
import type { PermitClient } from '#server/permit';
import type { Store } from '#server/store';
import { parseNewMeal } from '#server/validate';

export function mealRoutes(permit: PermitClient, store: Store): Router {
  const router = Router();

  router.get('/meals', checkPermission(permit, 'read', 'Meal'), (_req, res) => {
    res.json({ success: true, data: store.read().meals });
  });

  router.post('/meals', checkPermission(permit, 'create', 'Meal'), (req, res) => {
    const meal = { id: randomUUID(), ...parseNewMeal(req.body), vendor: callerOf(req) };
    store.update((data) => data.meals.unshift(meal));
    res.status(201).json({ success: true, data: meal, message: `${meal.name} created` });
  });

  router.delete('/meal/:id', checkPermission(permit, 'delete', 'Meal'), (req, res) => {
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
