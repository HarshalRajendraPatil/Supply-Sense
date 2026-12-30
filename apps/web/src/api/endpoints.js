import { apiDownload, apiEventStream, apiFetchBlob, apiRequest } from './client.js';

/**
 * Single readable map of all SupplySense backend endpoints.
 * Components import domain APIs from here instead of scattering raw URL strings.
 */
export const authApi = {
  login: (body) => apiRequest('/auth/login', { method: 'POST', body }),
  register: (body) => apiRequest('/auth/register', { method: 'POST', body }),
  logout: () => apiRequest('/auth/logout', { method: 'POST' }),
  me: () => apiRequest('/auth/me'),
  listOrganizations: () => apiRequest('/auth/organizations'),
  switchOrganization: (organizationId) =>
    apiRequest('/auth/switch-organization', { method: 'POST', body: { organizationId } }),
  acceptInvitation: (memberId) =>
    apiRequest(`/auth/invitations/${memberId}/accept`, { method: 'POST' }),
  declineInvitation: (memberId) =>
    apiRequest(`/auth/invitations/${memberId}/decline`, { method: 'POST' }),
  forgotPassword: (email) => apiRequest('/auth/forgot-password', { method: 'POST', body: { email } }),
  resetPassword: (body) => apiRequest('/auth/reset-password', { method: 'POST', body }),
};

export const orgApi = {
  getCurrent: () => apiRequest('/organizations/current'),
  updateCurrent: (body) => apiRequest('/organizations/current', { method: 'PATCH', body }),
  listMembers: () => apiRequest('/organizations/current/members'),
  inviteMember: (body) => apiRequest('/organizations/current/members', { method: 'POST', body }),
  updateMember: (id, body) =>
    apiRequest(`/organizations/current/members/${id}`, { method: 'PATCH', body }),
};

export const usersApi = {
  updateProfile: (body) => apiRequest('/users/me', { method: 'PATCH', body }),
  changePassword: (body) => apiRequest('/users/me/password', { method: 'POST', body }),
};

export const warehousesApi = {
  list: (includeArchived = false) =>
    apiRequest(`/warehouses${includeArchived ? '?includeArchived=true' : ''}`),
  create: (body) => apiRequest('/warehouses', { method: 'POST', body }),
  update: (id, body) => apiRequest(`/warehouses/${id}`, { method: 'PATCH', body }),
  archive: (id) => apiRequest(`/warehouses/${id}`, { method: 'DELETE' }),
};

export const productsApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return apiRequest(`/products${qs ? `?${qs}` : ''}`);
  },
  get: (id) => apiRequest(`/products/${id}`),
  create: (body) => apiRequest('/products', { method: 'POST', body }),
  update: (id, body) => apiRequest(`/products/${id}`, { method: 'PATCH', body }),
  archive: (id) => apiRequest(`/products/${id}`, { method: 'DELETE' }),
  upsertSupplierOffer: (id, body) =>
    apiRequest(`/products/${id}/supplier-products`, { method: 'POST', body }),
  removeSupplierOffer: (id, offerId) =>
    apiRequest(`/products/${id}/supplier-products/${offerId}`, { method: 'DELETE' }),
  listMatchCandidates: () => apiRequest('/products/match/candidates'),
  match: (body) => apiRequest('/products/match', { method: 'POST', body }),
  confirmMatch: (id, body) => apiRequest(`/products/match/${id}/confirm`, { method: 'POST', body }),
  retrainMatcher: (body = { includeSyntheticPrior: true }) =>
    apiRequest('/products/match/retrain', { method: 'POST', body }),
  backfillEmbeddings: (body = { sync: true, force: false }) =>
    apiRequest('/products/embeddings/backfill', { method: 'POST', body }),
  merge: (body) => apiRequest('/products/merge', { method: 'POST', body }),
};

export const suppliersApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return apiRequest(`/suppliers${qs ? `?${qs}` : ''}`);
  },
  get: (id) => apiRequest(`/suppliers/${id}`),
  create: (body) => apiRequest('/suppliers', { method: 'POST', body }),
  update: (id, body) => apiRequest(`/suppliers/${id}`, { method: 'PATCH', body }),
  recomputeMetrics: (id) => apiRequest(`/suppliers/${id}/metrics`),
  refreshMetricsAsync: (id) => apiRequest(`/suppliers/${id}/metrics/refresh`, { method: 'POST' }),
  getRisk: (id) => apiRequest(`/suppliers/${id}/risk`),
  compare: (productId) => apiRequest(`/suppliers/compare?productId=${encodeURIComponent(productId)}`),
};

function toQueryString(paramsOrLimit, fallbackKey = 'limit') {
  const obj = typeof paramsOrLimit === 'number' ? { [fallbackKey]: paramsOrLimit } : paramsOrLimit;
  return new URLSearchParams(
    Object.entries(obj || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ).toString();
}

export const inventoryApi = {
  listBalances: (params = {}) => {
    const qs = toQueryString(params);
    return apiRequest(`/inventory${qs ? `?${qs}` : ''}`);
  },
  getBySku: (sku) => apiRequest(`/inventory/${encodeURIComponent(sku)}`),
  listAlerts: () => apiRequest('/inventory/alerts'),
  listMovements: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/inventory/movements${qs ? `?${qs}` : ''}`);
  },
  recordMovement: (body) => apiRequest('/inventory/movements', { method: 'POST', body }),
  updateThresholds: (balanceId, body) =>
    apiRequest(`/inventory/balances/${balanceId}/thresholds`, { method: 'PATCH', body }),
  importFile: (file, mode = 'inventory') => {
    const formData = new FormData();
    formData.append('file', file);
    const endpoint = mode === 'sales' ? '/inventory/sales/import' : '/inventory/import';
    return apiRequest(endpoint, { method: 'POST', body: formData, isFormData: true });
  },
  listSales: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/inventory/sales${qs ? `?${qs}` : ''}`);
  },
  recordSalesEntry: (body) => apiRequest('/inventory/sales', { method: 'POST', body }),
};

export const procurementApi = {
  listRecommendations: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/recommendations${qs ? `?${qs}` : ''}`);
  },
  getRecommendation: (id) => apiRequest(`/recommendations/${id}`),
  generateRecommendations: (body = {}) =>
    apiRequest('/recommendations/generate', { method: 'POST', body }),
  modifyRecommendation: (id, body) =>
    apiRequest(`/recommendations/${id}`, { method: 'PATCH', body }),
  decideRecommendation: (id, action, body) =>
    apiRequest(`/recommendations/${id}/${action}`, { method: 'POST', body }),
  listPurchaseOrders: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/purchase-orders${qs ? `?${qs}` : ''}`);
  },
  getPurchaseOrder: (id) => apiRequest(`/purchase-orders/${id}`),
  createPurchaseOrder: (body) => apiRequest('/purchase-orders', { method: 'POST', body }),
  updatePoStatus: (id, status, notes) =>
    apiRequest(`/purchase-orders/${id}/status`, {
      method: 'PATCH',
      body: notes ? { status, notes } : { status },
    }),
  archivePurchaseOrder: (id) => apiRequest(`/purchase-orders/${id}/archive`, { method: 'POST' }),
  restorePurchaseOrder: (id) => apiRequest(`/purchase-orders/${id}/restore`, { method: 'POST' }),
  listInvoices: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/invoices${qs ? `?${qs}` : ''}`);
  },
  getInvoice: (id) => apiRequest(`/invoices/${id}`),
  createInvoice: (body) => apiRequest('/invoices', { method: 'POST', body }),
  updateInvoiceApproval: (id, approvalStatus, notes) =>
    apiRequest(`/invoices/${id}/approve`, {
      method: 'PATCH',
      body: notes ? { approvalStatus, notes } : { approvalStatus },
    }),
  listDeliveries: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/deliveries${qs ? `?${qs}` : ''}`);
  },
  getDelivery: (id) => apiRequest(`/deliveries/${id}`),
  recordDelivery: (body) => apiRequest('/deliveries', { method: 'POST', body }),
  updateDelivery: (id, body) => apiRequest(`/deliveries/${id}`, { method: 'PATCH', body }),
  listQuotations: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/quotations${qs ? `?${qs}` : ''}`);
  },
  getQuotation: (id) => apiRequest(`/quotations/${id}`),
  createQuotation: (body) => apiRequest('/quotations', { method: 'POST', body }),
  convertQuotationToPo: (id, body) =>
    apiRequest(`/quotations/${id}/convert-to-po`, { method: 'POST', body }),
  updateQuotationStatus: (id, status) =>
    apiRequest(`/quotations/${id}/status`, { method: 'PATCH', body: { status } }),
};

export const documentsApi = {
  list: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/documents${qs ? `?${qs}` : ''}`);
  },
  initiateUpload: (body) => apiRequest('/documents/upload/initiate', { method: 'POST', body }),
  completeUpload: (id) => apiRequest(`/documents/${id}/upload/complete`, { method: 'POST' }),
  download: (id, fileName) => apiDownload(`/documents/${id}/download`, fileName),
  getExtraction: (id) => apiRequest(`/documents/${id}/extraction`),
  autoFillExtraction: (id) => apiRequest(`/documents/${id}/extraction/auto-fill`, { method: 'POST' }),
  fetchPreviewBlob: (id) => apiFetchBlob(`/documents/${id}/download?inline=1`),
  updateExtraction: (id, body) =>
    apiRequest(`/documents/${id}/extraction`, { method: 'PATCH', body }),
  approve: (id, body) => apiRequest(`/documents/${id}/approve`, { method: 'POST', body }),
  reject: (id, body = {}) => apiRequest(`/documents/${id}/reject`, { method: 'POST', body }),
};

export const dashboardApi = {
  getSummary: () => apiRequest('/dashboard/summary'),
};

export const intelligenceApi = {
  listForecasts: () => apiRequest('/forecasts'),
  queueForecast: (horizonDays = 14) =>
    apiRequest('/forecasts/generate', { method: 'POST', body: { horizonDays } }),
  listAnomalies: () => apiRequest('/anomalies'),
  queueAnomalyScan: () => apiRequest('/anomalies/scan', { method: 'POST', body: {} }),
  reviewAnomaly: (id, body) => apiRequest(`/anomalies/${id}/review`, { method: 'PATCH', body }),
  listSimulations: () => apiRequest('/simulations'),
  queueSimulation: (body) => apiRequest('/simulations', { method: 'POST', body }),
};

export const jobsApi = {
  list: (params = 50) => {
    const query = typeof params === 'number' ? { limit: params } : params;
    const qs = new URLSearchParams(
      Object.entries(query || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''),
    ).toString();
    return apiRequest(`/jobs${qs ? `?${qs}` : ''}`);
  },
  get: (id) => apiRequest(`/jobs/${id}`),
  retry: (id) => apiRequest(`/jobs/${id}/retry`, { method: 'POST' }),
  cancel: (id) => apiRequest(`/jobs/${id}/cancel`, { method: 'POST' }),
  stream: (handlers) => apiEventStream('/jobs/stream', handlers),
};

export const notificationsApi = {
  list: (params = 50) => {
    const qs = toQueryString(params);
    return apiRequest(`/notifications${qs ? `?${qs}` : ''}`);
  },
  markRead: (id) => apiRequest(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllRead: () => apiRequest('/notifications/read-all', { method: 'POST' }),
};

export const auditApi = {
  list: (params = 20) => {
    const qs = toQueryString(params);
    return apiRequest(`/audit${qs ? `?${qs}` : ''}`);
  },
};
