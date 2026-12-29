import express from 'express';
import {
  approveDocumentSchema,
  initiateUploadSchema,
  paginationQuerySchema,
  PERMISSIONS,
  rejectDocumentSchema,
  updateExtractionSchema,
} from '@supplysense/contracts';
import { env } from '../../config/env.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/rbac.js';
import { validate, validateObjectIdParam } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import * as documentsController from './documents.controller.js';
import { verifySignedUploadRequest } from './documents.service.js';

const router = express.Router();

// Verify signed HMAC token BEFORE buffering raw binary payload into heap
router.put(
  '/:id/upload/binary',
  validateObjectIdParam('id', 'document'),
  asyncHandler(verifySignedUploadRequest),
  express.raw({ type: '*/*', limit: `${env.MAX_UPLOAD_SIZE_MB}mb` }),
  asyncHandler(documentsController.uploadBinary),
);

router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.DOCUMENTS_READ), validate(paginationQuerySchema, 'query'), asyncHandler(documentsController.listDocuments));
router.post('/upload/initiate', requirePermission(PERMISSIONS.DOCUMENTS_WRITE), validate(initiateUploadSchema), asyncHandler(documentsController.initiateUpload));
router.post('/:id/upload/complete', requirePermission(PERMISSIONS.DOCUMENTS_WRITE), validateObjectIdParam('id', 'document'), asyncHandler(documentsController.completeUpload));
router.get('/:id', requirePermission(PERMISSIONS.DOCUMENTS_READ), validateObjectIdParam('id', 'document'), asyncHandler(documentsController.getDocument));
router.get('/:id/status', requirePermission(PERMISSIONS.DOCUMENTS_READ), validateObjectIdParam('id', 'document'), asyncHandler(documentsController.getDocumentStatus));
router.get('/:id/download', requirePermission(PERMISSIONS.DOCUMENTS_READ), validateObjectIdParam('id', 'document'), asyncHandler(documentsController.downloadDocument));
router.get('/:id/extraction', requirePermission(PERMISSIONS.DOCUMENTS_READ), validateObjectIdParam('id', 'document'), asyncHandler(documentsController.getExtraction));
router.patch('/:id/extraction', requirePermission(PERMISSIONS.DOCUMENTS_WRITE), validateObjectIdParam('id', 'document'), validate(updateExtractionSchema), asyncHandler(documentsController.patchExtraction));
router.post('/:id/extraction/auto-fill', requirePermission(PERMISSIONS.DOCUMENTS_WRITE), validateObjectIdParam('id', 'document'), asyncHandler(documentsController.autoFillExtraction));
router.post('/:id/approve', requirePermission(PERMISSIONS.DOCUMENTS_APPROVE), validateObjectIdParam('id', 'document'), validate(approveDocumentSchema), asyncHandler(documentsController.approveDocument));
router.post('/:id/reject', requirePermission(PERMISSIONS.DOCUMENTS_APPROVE), validateObjectIdParam('id', 'document'), validate(rejectDocumentSchema), asyncHandler(documentsController.rejectDocument));

export default router;
