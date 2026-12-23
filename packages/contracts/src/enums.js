/**
 * Shared domain enums for SupplySense.
 * Frozen arrays are consumed directly by Mongoose schemas, Zod validators, and React selectors.
 */

// --- Identity, Membership & General Entity Lifecycle ---
/** Organization member roles ordered from highest to lowest privilege. */
export const ROLES = Object.freeze([
  'admin',
  'procurement_manager',
  'inventory_manager',
  'viewer',
]);

/** Membership lifecycle inside a specific organization. */
export const MEMBER_STATUSES = Object.freeze(['active', 'invited', 'suspended']);
/** Global user account status across the platform. */
export const USER_STATUSES = Object.freeze(['active', 'suspended']);
/** Standard soft-delete status for master records (products, warehouses). */
export const ENTITY_STATUSES = Object.freeze(['active', 'archived']);
/** Supplier lifecycle; `inactive` pauses ordering without full archiving. */
export const SUPPLIER_STATUSES = Object.freeze(['active', 'inactive', 'archived']);
/** Supported ISO 4217 currency codes. */
export const CURRENCIES = Object.freeze(['INR', 'AED', 'USD', 'EUR', 'GBP', 'SAR', 'SGD', 'JPY']);

// --- Catalog, Inventory & Sales ---
/** Canonical units of measure for products and supplier offers. */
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

/** Append-only inventory ledger movement types. */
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

/** Stock availability indicator recorded on sales history rows (helps distinguish zero sales from stockouts). */
export const AVAILABILITY_STATUSES = Object.freeze(['available', 'stockout', 'unknown']);

// --- Procurement Lifecycle ---
/** Allowed purchase order workflow states. */
export const PO_STATUSES = Object.freeze([
  'draft',
  'sent',
  'confirmed',
  'partially_received',
  'received',
  'cancelled',
]);

/** Supplier quotation lifecycle states. */
export const QUOTATION_STATUSES = Object.freeze([
  'active',
  'converted',
  'expired',
  'archived',
]);

/** Supplier invoice review and duplicate-detection states. */
export const INVOICE_APPROVAL_STATUSES = Object.freeze([
  'pending_review',
  'approved',
  'rejected',
  'duplicate_flagged',
]);

/** Recorded delivery timeliness/outcome states (one canonical delivery record per PO). */
export const DELIVERY_STATUSES = Object.freeze([
  'on_time',
  'late',
  'partial',
  'cancelled',
]);

// --- Documents & Product Matching ---
/** Supported uploaded business document categories. */
export const DOCUMENT_TYPES = Object.freeze([
  'invoice',
  'purchase_order',
  'quotation',
  'delivery_receipt',
]);

/** Processing lifecycle from initial upload through review and approval/rejection. */
export const DOCUMENT_PROCESSING_STATUSES = Object.freeze([
  'uploaded',
  'queued',
  'processing',
  'awaiting_review',
  'completed',
  'failed',
  'rejected',
]);

/** Confidence bucket assigned when matching raw descriptions to canonical SKUs. */
export const MATCH_CLASSIFICATIONS = Object.freeze([
  'high_confidence',
  'possible_match',
  'uncertain',
  'no_match',
]);

/** Human review decision recorded on a product match candidate. */
export const MATCH_DECISIONS = Object.freeze([
  'pending',
  'confirmed',
  'rejected',
  'corrected',
]);

// --- Recommendations, Risk & Intelligence ---
/** Full lifecycle states of a procurement recommendation (includes initial `draft`). */
export const RECOMMENDATION_STATUSES = Object.freeze([
  'draft',
  'approved',
  'rejected',
  'deferred',
  'modified',
]);

/** Terminal/review decisions a human reviewer can submit on a recommendation. */
export const RECOMMENDATION_DECISIONS = Object.freeze([
  'approved',
  'rejected',
  'deferred',
  'modified',
]);

/** Supplier delivery-risk tiers; `insufficient_data` is used when delivery history is below threshold. */
export const RISK_CATEGORIES = Object.freeze([
  'low',
  'medium',
  'high',
  'insufficient_data',
]);

/** Human triage states for flagged price anomalies. */
export const ANOMALY_REVIEW_STATUSES = Object.freeze([
  'pending_review',
  'legitimate',
  'requires_investigation',
  'dismissed',
]);

// --- Background Jobs & Notifications ---
/** Public statuses exposed for durable `ProcessingJob` records. */
export const JOB_STATUSES = Object.freeze([
  'queued',
  'running',
  'awaiting_review',
  'completed',
  'failed',
  'cancelled',
  'partially_completed',
]);

/** In-app notification categories used for filtering, routing, and email preferences. */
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
