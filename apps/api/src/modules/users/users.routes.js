import express from 'express';
import bcrypt from 'bcryptjs';
import { changePasswordSchema, updateProfileSchema } from '@supplysense/contracts';
import { RefreshToken, User } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { badRequest, notFound } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { getRefreshCookieOptions, REFRESH_COOKIE_NAME } from '../../utils/tokens.js';

const router = express.Router();
router.use(authenticate);

router.patch(
  '/me',
  validate(updateProfileSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id);
    if (!user) throw notFound('User not found');

    if (req.body.name !== undefined) user.name = req.body.name;
    if (req.body.notificationPreferences) {
      const currentPrefs = user.notificationPreferences?.toObject?.() || {};
      user.notificationPreferences = {
        ...currentPrefs,
        ...req.body.notificationPreferences,
      };
    }

    await user.save();
    return res.json({
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        notificationPreferences: user.notificationPreferences,
      },
    });
  }),
);

router.post(
  '/me/password',
  validate(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id).select('+passwordHash');
    if (!user) throw notFound('User not found');

    const matches = await bcrypt.compare(req.body.currentPassword, user.passwordHash);
    if (!matches) {
      throw badRequest('Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
    }

    user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
    await user.save();

    await RefreshToken.updateMany(
      { userId: user._id, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );

    const { maxAge: _maxAge, ...clearOpts } = getRefreshCookieOptions();
    res.clearCookie(REFRESH_COOKIE_NAME, clearOpts);
    return res.json({ message: 'Password updated successfully. Please sign in again.', sessionRevoked: true });
  }),
);

export default router;
