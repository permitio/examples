import express from 'express';
import {
  addMemberToCompany,
  createCompany,
  getCompaniesForUser,
} from '#src/controllers/companyController';
import { authMiddleware } from '#src/middleware/auth';

const router = express.Router();

// Create a company; the signed-in user becomes its admin.
router.post('/', authMiddleware, createCompany);

// The signed-in user's companies, with its roles in each.
router.get('/', authMiddleware, getCompaniesForUser);

// Add a member to a company (its admins only).
router.post('/members', authMiddleware, addMemberToCompany);

export default router;
