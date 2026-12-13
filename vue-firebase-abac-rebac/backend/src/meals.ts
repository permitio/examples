import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { notFound } from '#backend/errors';
import { uidOf } from '#backend/locals';
import { checkPermission } from '#backend/middleware/permissions/check-permission';
import type { PermitClient } from '#backend/middleware/permissions/permit';
import type { Store } from '#backend/store';
import { parseNewMeal } from '#backend/validate';

export function mealRoutes(store: Store, permit: PermitClient): Router {
  const router = Router();
  const can = (action: string) => checkPermission(permit, action, 'Meal');

  router.get('/meals', can('read'), (_req, res) => {
    res.json({ success: true, data: store.read().meals });
  });

  router.post('/meals', can('create'), (req, res) => {
    const meal = { id: randomUUID(), ...parseNewMeal(req.body), vendor: uidOf(res) };
    store.update((data) => data.meals.unshift(meal));
    res.status(201).json({ success: true, data: meal, message: `${meal.name} created` });
  });

  router.delete('/meal/:id', can('delete'), (req, res) => {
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
