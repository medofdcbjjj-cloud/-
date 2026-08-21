import { request } from './http.js';
import { ApiError } from './http.js';
import { getSessionToken } from './session.js';

function queryString(values) {
  const query = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== '' && value !== undefined && value !== false) query.set(key, String(value));
  });
  const serialized = query.toString();
  return serialized ? `?${serialized}` : '';
}

export const api = {
  getCategories: () => request('/categories'),
  getProducts: (filters = {}) => request(`/products${queryString(filters)}`),
  getProductById: (id) => request(`/products/${encodeURIComponent(id)}`),
  addProduct: (data) => request('/products', { method: 'POST', body: data }),
  updateProduct: (id, data) => request(`/products/${encodeURIComponent(id)}`, { method: 'PUT', body: data }),
  deleteProduct: (id) => request(`/products/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getArchivedProducts: () => request('/products/archived'),
  restoreProduct: (id) => request(`/products/${encodeURIComponent(id)}/restore`, { method: 'POST', body: {} }),
  async exportProducts(filters = {}) {
    const query = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== '' && value !== undefined && value !== false && value !== null) query.set(key, String(value));
    });
    const sessionToken = getSessionToken();
    const headers = new Headers();
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
    const response = await fetch(`/api/products/export?${query.toString()}`, { headers });
    if (!response.ok) throw new ApiError('Failed to export products', response.status);
    const blob = await response.blob();
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = /filename="?([^";]+)"?/.exec(disposition);
    const filename = match ? match[1] : `products-${Date.now()}.xlsx`;
    return { blob, filename };
  },
  getInventory: (filters = {}) => request(`/inventory${queryString(filters)}`),
  getDashboardStats: () => request('/dashboard'),
  getRecentOperations: (limit = 10) => request(`/operations${queryString({ limit })}`),
  async addOperation(data) {
    const result = await request('/operations', { method: 'POST', body: data });
    return result.operation;
  },
  getReport: (period) => request(`/reports${queryString({ period })}`),
  getSuppliers: (enabledOnly = false) => request(`/suppliers${queryString({ enabled: enabledOnly })}`),
  addSupplier: (data) => request('/suppliers', { method: 'POST', body: data }),
  updateSupplier: (id, data) => request(`/suppliers/${encodeURIComponent(id)}`, { method: 'PUT', body: data }),
  getSupplierPayments: (filters = {}) => request(`/suppliers/payments/list${queryString(filters)}`),
  addSupplierPayment: (supplierId, data) => request(`/suppliers/${encodeURIComponent(supplierId)}/payments`, { method: 'POST', body: data }),
  getCreditTransactions: (filters = {}) => request(`/credit${queryString(filters)}`),
  getCreditSummary: () => request('/credit/summary'),
  getCreditTransaction: (id) => request(`/credit/${encodeURIComponent(id)}`),
  addCreditTransaction: (data) => request('/credit', { method: 'POST', body: data }),
  getCreditPayments: (id) => request(`/credit/${encodeURIComponent(id)}/payments`),
  addCreditPayment: (id, data) => request(`/credit/${encodeURIComponent(id)}/payments`, { method: 'POST', body: data }),
  getSettings: () => request('/settings'),
    saveSettings: (data) => request('/settings', { method: 'PUT', body: data }),
    listBackups: () => request('/backups'),
    createBackup: () => request('/backups', { method: 'POST', body: {} }),
    restoreBackup: (data) => request('/backups/restore', { method: 'POST', body: data }),
    listAuditLogs: (query = '') => request(`/audit${query ? `?${query}` : ''}`),
  getPublicStore: () => request('/store/identity'),
  async analyzeProductImport(file) {
    const sessionToken = getSessionToken();
    const headers = new Headers();
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);
    headers.set('x-filename', encodeURIComponent(file.name));
    const response = await fetch(`/api/products/import/analyse?filename=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers,
      body: file,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new ApiError(payload.error || payload.message || 'Request failed', response.status, payload.details);
    }
    return response.json();
  },
  previewProductImport: (data) => request('/products/import/preview', { method: 'POST', body: data }),
  commitProductImport: (data) => request('/products/import/commit', { method: 'POST', body: data }),
  cancelProductImport: (data) => request('/products/import/cancel', { method: 'POST', body: data }),
  getWhatsappStatus: () => request('/whatsapp/status'),
  generateQR: () => request('/whatsapp/qr', { method: 'POST', body: {} }),
  unlinkWhatsapp: () => request('/whatsapp/link', { method: 'DELETE' }),
  getAuthorizedNumbers: () => request('/whatsapp/authorized-numbers'),
  addAuthorizedNumber: (data) => request('/whatsapp/authorized-numbers', { method: 'POST', body: data }),
  updateAuthorizedNumber: (id, data) => request(`/whatsapp/authorized-numbers/${id}`, { method: 'PUT', body: data }),
  deleteAuthorizedNumber: (id) => request(`/whatsapp/authorized-numbers/${id}`, { method: 'DELETE' }),
  sendWhatsappTestMessage: (id) => request(`/whatsapp/authorized-numbers/${id}/test`, { method: 'POST', body: {} }),
  getWhatsappMenu: () => request('/whatsapp/menu'),
  saveWhatsappMenu: (data) => request('/whatsapp/menu', { method: 'PUT', body: data }),
  resetWhatsappMenu: () => request('/whatsapp/menu/reset', { method: 'POST', body: {} }),
  isLowStock: (product) => product.qty <= product.minQty,
  formatPrice: (number) => `${Number(number).toLocaleString('ar-EG')} ج.م`,
  formatTime(isoString) {
    const difference = Date.now() - new Date(isoString).getTime();
    const minutes = Math.floor(difference / 60000);
    if (minutes < 1) return 'منذ لحظات';
    if (minutes < 60) return `منذ ${minutes} دقيقة`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `منذ ${hours} ساعة`;
    return `منذ ${Math.floor(hours / 24)} يوم`;
  },
};
