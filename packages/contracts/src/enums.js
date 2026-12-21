export const ROLES = Object.freeze([
  'admin',
  'procurement_manager',
  'inventory_manager',
  'viewer',
]);

export const MEMBER_STATUSES = Object.freeze(['active', 'invited', 'suspended']);
export const USER_STATUSES = Object.freeze(['active', 'suspended']);
export const ENTITY_STATUSES = Object.freeze(['active', 'archived']);
export const SUPPLIER_STATUSES = Object.freeze(['active', 'inactive', 'archived']);
export const CURRENCIES = Object.freeze(['INR', 'AED', 'USD', 'EUR', 'GBP', 'SAR', 'SGD', 'JPY']);

export const PRODUCT_UNITS = Object.freeze([
  'unit',
  'pcs',
  'box',
  'pack',
  'kg',
  'g',
  'litre',
  'ml',
  'meter',
  'roll',
  'pallet',
  'set',
]);

export const MOVEMENT_TYPES = Object.freeze([
  'receipt',
  'issue',
  'adjustment_in',
  'adjustment_out',
  'reserve',
  'release',
  'transfer_in',
  'transfer_out',
]);

export const AVAILABILITY_STATUSES = Object.freeze(['available', 'stockout', 'unknown']);

export const PO_STATUSES = Object.freeze([
  'draft',
  'sent',
  'confirmed',
  'partially_received',
  'received',
  'cancelled',
]);

export const QUOTATION_STATUSES = Object.freeze([
  'active',
  'converted',
  'expired',
  'archived',
]);

export const INVOICE_APPROVAL_STATUSES = Object.freeze([
  'pending_review',
  'approved',
  'rejected',
  'duplicate_flagged',
]);

export const DELIVERY_STATUSES = Object.freeze([
  'on_time',
  'late',
  'partial',
  'cancelled',
]);

export const DOCUMENT_TYPES = Object.freeze([
  'invoice',
  'purchase_order',
  'quotation',
  'delivery_receipt',
]);

export const DOCUMENT_PROCESSING_STATUSES = Object.freeze([
  'uploaded',
  'queued',
  'processing',
  'awaiting_review',
  'completed',
  'failed',
  'rejected',
]);

export const MATCH_CLASSIFICATIONS = Object.freeze([
  'high_confidence',
  'possible_match',
  'uncertain',
  'no_match',
]);

export const MATCH_DECISIONS = Object.freeze([
  'pending',
  'confirmed',
  'rejected',
  'corrected',
]);

export const RECOMMENDATION_STATUSES = Object.freeze([
  'draft',
  'approved',
  'rejected',
  'deferred',
  'modified',
]);

export const RECOMMENDATION_DECISIONS = Object.freeze([
  'approved',
  'rejected',
  'deferred',
  'modified',
]);

export const RISK_CATEGORIES = Object.freeze([
  'low',
  'medium',
  'high',
  'insufficient_data',
]);

export const ANOMALY_REVIEW_STATUSES = Object.freeze([
  'pending_review',
  'legitimate',
  'requires_investigation',
  'dismissed',
]);

export const JOB_STATUSES = Object.freeze([
  'queued',
  'running',
  'awaiting_review',
  'completed',
  'failed',
  'cancelled',
  'partially_completed',
]);

export const NOTIFICATION_TYPES = Object.freeze([
  'low_stock',
  'critical_stock',
  'out_of_stock',
  'overstock',
  'price_anomaly',
  'supplier_risk',
  'document_failed',
  'document_review_needed',
  'recommendation_pending',
  'forecast_refresh',
  'system',
]);
