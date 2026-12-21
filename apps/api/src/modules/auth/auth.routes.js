import express from 'express';
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  switchOrganizationSchema,
} from '@supplysense/contracts';
import { authenticate } from '../../middleware/auth.js';
import { authLimiter, refreshLimiter } from '../../middleware/rateLimiter.js';
import { validate, validateObjectIdParam } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import * as authController from './auth.controller.js';

const router = express.Router();

router.post('/register', authLimiter, validate(registerSchema), asyncHandler(authController.register));
router.post('/login', authLimiter, validate(loginSchema), asyncHandler(authController.login));
router.post('/refresh', refreshLimiter, asyncHandler(authController.refresh));
router.post('/logout', asyncHandler(authController.logout));
router.get('/me', authenticate, asyncHandler(authController.me));
router.get('/organizations', authenticate, asyncHandler(authController.listOrganizations));
router.post('/switch-organization', authenticate, validate(switchOrganizationSchema), asyncHandler(authController.switchOrganization));
router.post('/invitations/:memberId/accept', authenticate, validateObjectIdParam('memberId', 'invitation'), asyncHandler(authController.acceptInvitation));
router.post('/invitations/:memberId/decline', authenticate, validateObjectIdParam('memberId', 'invitation'), asyncHandler(authController.declineInvitation));
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), asyncHandler(authController.forgotPassword));
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), asyncHandler(authController.resetPassword));

export default router;
