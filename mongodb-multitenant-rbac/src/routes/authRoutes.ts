import express from 'express';
import { loginUser, registerUser } from '#src/controllers/authController';

const router = express.Router();

router.post('/register', registerUser);
router.post('/login', loginUser);

export default router;
