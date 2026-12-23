/**
 * Configurable RBAC Permission Matrix per PRD Section 5.2 (FR-004).
 * Roles: admin, procurement_manager, inventory_manager, viewer.
 */
export const PERMISSIONS = Object.freeze({
  // Organization, membership & audit governance
  ORG_READ: 'org:read',
  ORG_UPDATE: 'org:update',
  MEMBERS_READ: 'members:read',
  MEMBERS_MANAGE: 'members:manage',
  AUDIT_READ: 'audit:read',

  // Warehouses
  WAREHOUSES_READ: 'warehouses:read',
  WAREHOUSES_WRITE: 'warehouses:write',

  // Canonical catalog & SKU matching
  PRODUCTS_READ: 'products:read',
  PRODUCTS_WRITE: 'products:write',
  PRODUCTS_ARCHIVE: 'products:archive',
  PRODUCTS_MATCH: 'products:match',

  // Suppliers
  SUPPLIERS_READ: 'suppliers:read',
  SUPPLIERS_WRITE: 'suppliers:write',

  // Inventory ledger & sales history
  INVENTORY_READ: 'inventory:read',
  INVENTORY_WRITE: 'inventory:write',
  INVENTORY_IMPORT: 'inventory:import',
  SALES_READ: 'sales:read',
  SALES_IMPORT: 'sales:import',

  // Procurement lifecycle & approvals
  PROCUREMENT_READ: 'procurement:read',
  PROCUREMENT_WRITE: 'procurement:write',
  INVOICES_APPROVE: 'invoices:approve',
  RECOMMENDATIONS_READ: 'recommendations:read',
  RECOMMENDATIONS_GENERATE: 'recommendations:generate',
  RECOMMENDATIONS_APPROVE: 'recommendations:approve',

  // Document ingestion & review
  DOCUMENTS_READ: 'documents:read',
  DOCUMENTS_WRITE: 'documents:write',
  DOCUMENTS_APPROVE: 'documents:approve',

  // Intelligence, background jobs & notifications
  FORECASTS_READ: 'forecasts:read',
  FORECASTS_TRIGGER: 'forecasts:trigger',
  ANOMALIES_READ: 'anomalies:read',
  ANOMALIES_REVIEW: 'anomalies:review',
  SIMULATIONS_READ: 'simulations:read',
  SIMULATIONS_TRIGGER: 'simulations:trigger',
  ASSISTANT_USE: 'assistant:use',
  JOBS_READ: 'jobs:read',
  JOBS_RETRY: 'jobs:retry',
  JOBS_CANCEL: 'jobs:cancel',
  NOTIFICATIONS_READ: 'notifications:read',
});

const ALL_PERMISSIONS = Object.values(PERMISSIONS);

/**
 * Default permission grants per role.
 * Used on the API by `requirePermission(...)` and on the web UI via `can(...)`.
 */
export const ROLE_PERMISSIONS = Object.freeze({
  admin: Object.freeze([...ALL_PERMISSIONS]),
  procurement_manager: Object.freeze([
    PERMISSIONS.ORG_READ,
    PERMISSIONS.MEMBERS_READ,
    PERMISSIONS.WAREHOUSES_READ,
    PERMISSIONS.PRODUCTS_READ,
    PERMISSIONS.PRODUCTS_MATCH,
    PERMISSIONS.SUPPLIERS_READ,
    PERMISSIONS.SUPPLIERS_WRITE,
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.SALES_READ,
    PERMISSIONS.PROCUREMENT_READ,
    PERMISSIONS.PROCUREMENT_WRITE,
    PERMISSIONS.INVOICES_APPROVE,
    PERMISSIONS.RECOMMENDATIONS_READ,
    PERMISSIONS.RECOMMENDATIONS_GENERATE,
    PERMISSIONS.RECOMMENDATIONS_APPROVE,
    PERMISSIONS.DOCUMENTS_READ,
    PERMISSIONS.DOCUMENTS_WRITE,
    PERMISSIONS.DOCUMENTS_APPROVE,
    PERMISSIONS.FORECASTS_READ,
    PERMISSIONS.FORECASTS_TRIGGER,
    PERMISSIONS.ANOMALIES_READ,
    PERMISSIONS.ANOMALIES_REVIEW,
    PERMISSIONS.SIMULATIONS_READ,
    PERMISSIONS.SIMULATIONS_TRIGGER,
    PERMISSIONS.ASSISTANT_USE,
    PERMISSIONS.JOBS_READ,
    PERMISSIONS.JOBS_RETRY,
    PERMISSIONS.JOBS_CANCEL,
    PERMISSIONS.NOTIFICATIONS_READ,
  ]),
  inventory_manager: Object.freeze([
    PERMISSIONS.ORG_READ,
    PERMISSIONS.MEMBERS_READ,
    PERMISSIONS.WAREHOUSES_READ,
    PERMISSIONS.WAREHOUSES_WRITE,
    PERMISSIONS.PRODUCTS_READ,
    PERMISSIONS.PRODUCTS_WRITE,
    PERMISSIONS.PRODUCTS_MATCH,
    PERMISSIONS.SUPPLIERS_READ,
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.INVENTORY_WRITE,
    PERMISSIONS.INVENTORY_IMPORT,
    PERMISSIONS.SALES_READ,
    PERMISSIONS.SALES_IMPORT,
    PERMISSIONS.PROCUREMENT_READ,
    PERMISSIONS.RECOMMENDATIONS_READ,
    PERMISSIONS.RECOMMENDATIONS_GENERATE,
    PERMISSIONS.DOCUMENTS_READ,
    PERMISSIONS.DOCUMENTS_WRITE,
    PERMISSIONS.FORECASTS_READ,
    PERMISSIONS.FORECASTS_TRIGGER,
    PERMISSIONS.ANOMALIES_READ,
    PERMISSIONS.SIMULATIONS_READ,
    PERMISSIONS.ASSISTANT_USE,
    PERMISSIONS.JOBS_READ,
    PERMISSIONS.NOTIFICATIONS_READ,
  ]),
  viewer: Object.freeze([
    PERMISSIONS.ORG_READ,
    PERMISSIONS.WAREHOUSES_READ,
    PERMISSIONS.PRODUCTS_READ,
    PERMISSIONS.SUPPLIERS_READ,
    PERMISSIONS.INVENTORY_READ,
    PERMISSIONS.SALES_READ,
    PERMISSIONS.PROCUREMENT_READ,
    PERMISSIONS.RECOMMENDATIONS_READ,
    PERMISSIONS.DOCUMENTS_READ,
    PERMISSIONS.FORECASTS_READ,
    PERMISSIONS.ANOMALIES_READ,
    PERMISSIONS.SIMULATIONS_READ,
    PERMISSIONS.ASSISTANT_USE,
    PERMISSIONS.JOBS_READ,
    PERMISSIONS.NOTIFICATIONS_READ,
  ]),
});

/**
 * Checks whether a role holds a specific permission.
 * @param {string} role
 * @param {string} permission
 * @returns {boolean}
 */
export function hasPermission(role, permission) {
  const perms = ROLE_PERMISSIONS[role];
  if (!perms) return false;
  return perms.includes(permission);
}

/**
 * Returns the list of permissions granted to a role.
 * @param {string} role
 * @returns {readonly string[]}
 */
export function getPermissionsForRole(role) {
  return ROLE_PERMISSIONS[role] ?? [];
}
