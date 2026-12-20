import express from 'express';
import { assistantChatSchema, objectIdSchema, PERMISSIONS } from '@supplysense/contracts';
import { AssistantConversation } from '../../database/models/index.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { badRequest, notFound, serviceUnavailable } from '../../utils/AppError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';

const router = express.Router();
router.use(authenticate);

router.get(
  '/conversations',
  requirePermission(PERMISSIONS.ASSISTANT_USE),
  asyncHandler(async (req, res) => {
    const items = await AssistantConversation.find({
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
    })
      .select('title updatedAt createdAt')
      .sort({ updatedAt: -1 })
      .limit(50)
      .lean();
    return res.json({
      phaseStatus: 'pending_python_llm_rag',
      items: items.map((c) => ({ ...c, id: String(c._id) })),
    });
  }),
);

router.get(
  '/conversations/:id',
  requirePermission(PERMISSIONS.ASSISTANT_USE),
  asyncHandler(async (req, res) => {
    if (!objectIdSchema.safeParse(req.params.id).success) throw badRequest('Invalid conversation ID');
    const convo = await AssistantConversation.findOne({
      _id: req.params.id,
      organizationId: req.tenant.organizationId,
      userId: req.user.id,
    }).lean();
    if (!convo) throw notFound('Conversation not found');
    return res.json({ conversation: { ...convo, id: String(convo._id) } });
  }),
);

router.post(
  '/chat',
  requirePermission(PERMISSIONS.ASSISTANT_USE),
  validate(assistantChatSchema),
  asyncHandler(async () => {
    throw serviceUnavailable(
      'AI Procurement Assistant requires the Python FastAPI LLM/RAG service, which is planned for a later phase.',
      'AI_SERVICE_NOT_CONFIGURED',
    );
  }),
);

export default router;
