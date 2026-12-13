import express from 'express';
import {
  createTicket,
  deleteTicket,
  getTicketsForUser,
  updateTicket,
} from '#src/controllers/ticketController';
import { authMiddleware } from '#src/middleware/auth';

const router = express.Router();

// Create a ticket in a company.
router.post('/', authMiddleware, createTicket);

// The tickets the signed-in user may read.
router.get('/', authMiddleware, getTicketsForUser);

// Update a ticket.
router.put('/:ticketId', authMiddleware, updateTicket);

// Delete a ticket.
router.delete('/:ticketId', authMiddleware, deleteTicket);

export default router;
