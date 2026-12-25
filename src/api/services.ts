import { api, ApiError } from './client';
import type { BudgetRow, BudgetInput, ScheduledItem, ScheduledInput, Rule, RuleInput } from '../types';
import type {
  ApiAccount,
  ApiCategory,
  ApiPayee,
  ApiTransaction,
  ApiExportLog,
  CreateTransactionRequest,
  CreateAccountRequest,
  CreateCategoryRequest,
  CreatePayeeRequest,
} from './types';

export const accountsService = {
  async getAll(): Promise<ApiAccount[]> {
    return api.get('/accounts');
  },

  async create(data: CreateAccountRequest): Promise<{ id: number }> {
    return api.post('/accounts', data);
  },

  async update(id: number, data: Partial<CreateAccountRequest>): Promise<{ message: string }> {
    return api.put(`/accounts/${id}`, data);
  },

  async delete(id: number): Promise<null> {
    return api.delete(`/accounts/${id}`);
  },
  
  async renameCurrency(oldCode: string, newCode: string): Promise<{ message: string }> {
    return api.post('/accounts/rename-currency', { oldCode, newCode });
  },
};

export interface XhbImportResult {
  summary: {
    accounts: number;
    categories: number;
    payees: number;
    transactions: number;
    transfers: number;
    budgets: number;
    scheduled: number;
    templates?: number;
    rules: number;
    currencies: string[];
    warnings: string[];
  };
  hasExistingData?: boolean;
  message?: string;
}

export interface StoredBackup {
  name: string;
  kind: 'daily' | 'safety';
  action: string | null;
  size: number;
  createdAt: string;
}

export const systemService = {
  async backup(): Promise<void> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/system/backup`, {
      credentials: 'include',
    });
    
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(`Backup failed: ${response.status} ${err.error || ''}`);
    }
    
    const contentDisposition = response.headers.get('Content-Disposition');
    let filename = `database-backup.db`;
    if (contentDisposition && contentDisposition.indexOf('attachment') !== -1) {
      const filenameRegex = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/;
      const matches = filenameRegex.exec(contentDisposition);
      if (matches != null && matches[1]) { 
        filename = matches[1].replace(/['"]/g, '');
      }
    }
    
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },

  async reset(): Promise<{ message: string }> {
    return api.post('/system/reset', {});
  },

  async restore(file: File): Promise<{ message: string }> {
    const formData = new FormData();
    formData.append('database', file);
    
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/system/restore`, {
      method: 'POST',
      body: formData,
      credentials: 'include',
    });
    
    if (!response.ok) {
        const err = await response.json().catch(() => ({ error: 'Restore failed' }));
        throw new Error(err.error || 'Restore failed');
    }
    
    return response.json();
  },

  /** Automatic (daily) and safety backups stored on the server (admin only) */
  async listBackups(): Promise<StoredBackup[]> {
    return api.get('/system/backups');
  },

  async downloadBackup(name: string): Promise<void> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/system/backups/${encodeURIComponent(name)}`, { credentials: 'include' });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || `Download failed (${response.status})`);
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },

  async restoreBackup(name: string): Promise<{ message: string }> {
    return api.post(`/system/backups/${encodeURIComponent(name)}/restore`, {});
  },

  /** Download all data as a HomeBank .xhb file (admin only) */
  async exportXhb(): Promise<void> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/system/export-xhb`, { credentials: 'include' });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || `Export failed (${response.status})`);
    }
    const blob = await response.blob();
    const match = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') || '');
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match?.[1] || 'homebank-bridge.xhb';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  },

  /** Preview or import a HomeBank .xhb file (admin only) */
  async importXhb(file: File, mode: 'preview' | 'import', replace = false): Promise<XhbImportResult> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('mode', mode);
    formData.append('replace', replace ? 'true' : 'false');
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/system/import-xhb`, {
      method: 'POST',
      body: formData,
      credentials: 'include',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Import failed (${response.status})`);
    return data;
  },

  async getSettings(): Promise<Record<string, string>> {
    return api.get('/system/settings');
  },

  async updateSetting(key: string, value: string): Promise<{ key: string; value: string }> {
    return api.put(`/system/settings/${key}`, { value });
  },
};

export const categoriesService = {
  async getAll(): Promise<ApiCategory[]> {
    return api.get('/categories');
  },

  async create(data: CreateCategoryRequest): Promise<{ id: number }> {
    return api.post('/categories', data);
  },

  async update(id: number, data: Partial<CreateCategoryRequest>): Promise<{ message: string }> {
    return api.put(`/categories/${id}`, data);
  },

  async delete(id: number): Promise<null> {
    return api.delete(`/categories/${id}`);
  },

  async exportCSV(): Promise<void> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/categories/export`);
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Export failed' }));
      throw new ApiError(response.status, error.error || 'Failed to export CSV', error.details);
    }
    
    const blob = await response.blob();
    const csv_content = await blob.text();
    // Backend doesn't send header for category exports
    const count = csv_content.split('\n').filter(l => l.trim()).length;
    const filename = `categories_${new Date().toISOString().split('T')[0]}.csv`;

    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);

    // Create log entry
    await exportLogService.createLog({
        filename,
        count: count > 0 ? count : 0,
        csv_content
    }).catch(err => console.error('Failed to log category export', err));
  },

  async importCSV(csvContent: string): Promise<{ message: string; count: number }> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/categories/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv' },
      body: csvContent,
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Import failed' }));
      throw new ApiError(response.status, error.error || 'Failed to import CSV', error.details);
    }
    
    return response.json();
  },
};

export const payeesService = {
  async getAll(): Promise<ApiPayee[]> {
    return api.get('/payees');
  },

  async create(data: CreatePayeeRequest): Promise<{ id: number }> {
    return api.post('/payees', data);
  },

  async update(id: number, data: Partial<CreatePayeeRequest>): Promise<{ message: string }> {
    return api.put(`/payees/${id}`, data);
  },

  async delete(id: number): Promise<null> {
    return api.delete(`/payees/${id}`);
  },

  async exportCSV(): Promise<void> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/payees/export`);
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Export failed' }));
      throw new ApiError(response.status, error.error || 'Failed to export CSV', error.details);
    }
    
    const blob = await response.blob();
    const csv_content = await blob.text();
    // Backend doesn't send header for payee exports
    const count = csv_content.split('\n').filter(l => l.trim()).length;
    const filename = `payees_${new Date().toISOString().split('T')[0]}.csv`;

    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);

    // Create log entry
    await exportLogService.createLog({
        filename,
        count: count > 0 ? count : 0,
        csv_content
    }).catch(err => console.error('Failed to log payee export', err));
  },

  async importCSV(csvContent: string, skipDuplicates?: boolean): Promise<{ message: string; count: number }> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/payees/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csvData: csvContent, skipDuplicates }),
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Import failed' }));
      throw new ApiError(response.status, error.error || 'Failed to import CSV', error.details);
    }
    
    return response.json();
  },

  async checkDuplicates(candidates: { name: string }[]): Promise<any[]> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/payees/import-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidates }),
    });
    if (!response.ok) throw new Error('Failed to check duplicates');
    const data = await response.json();
    return data.duplicates;
  },
};

export const transactionsService = {
  async getAll(filters?: {
    accountId?: number;
    from?: string;
    to?: string;
  }): Promise<ApiTransaction[]> {
    const params = new URLSearchParams();
    if (filters?.accountId) params.append('accountId', String(filters.accountId));
    if (filters?.from) params.append('from', filters.from);
    if (filters?.to) params.append('to', filters.to);

    const query = params.toString();
    return api.get(`/transactions${query ? `?${query}` : ''}`);
  },

  async create(data: CreateTransactionRequest): Promise<{ id?: number; message?: string; transferId?: string }> {
    return api.post('/transactions', data);
  },

  async update(
    id: number,
    data: Partial<Omit<CreateTransactionRequest, 'type'>>
  ): Promise<{ message: string }> {
    return api.put(`/transactions/${id}`, data);
  },

  async delete(id: number): Promise<null> {
    return api.delete(`/transactions/${id}`);
  },

  async setStatus(ids: number[], status: 0 | 1 | 2): Promise<{ updated: number }> {
    return api.post('/transactions/status', { ids, status });
  },

  async checkDuplicates(candidates: { date: string; payee: string; amount: number }[], dateFormat?: string): Promise<any[]> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/transactions/import-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidates, dateFormat }),
    });
    if (!response.ok) throw new Error('Failed to check duplicates');
    const data = await response.json();
    return data.duplicates;
  },

  async importCSV(csvContent: string, accountId?: number, skipDuplicates?: boolean, dateFormat?: string): Promise<{ message: string; count: number }> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/transactions/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csvData: csvContent, accountId, skipDuplicates, dateFormat }),
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Import failed' }));
      throw new ApiError(response.status, error.error || 'Failed to import CSV', error.details);
    }
    
    return response.json();
  },

  async exportCSV(filters: {
    ids?: number[];
    accountId?: number;
    from?: string;
    to?: string;
    categoryId?: number;
    payee?: string;
    grouped?: boolean;
    dateFormat?: string;
    decimalSeparator?: string;
    filename?: string; // New: suggested filename
  }): Promise<void | Record<number, { name: string; csv: string; count: number }>> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/transactions/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(filters),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Export failed' }));
      throw new ApiError(response.status, error.error || 'Failed to export CSV', error.details);
    }

    if (filters.grouped) {
        const data = await response.json();
        return data as Record<number, { name: string; csv: string; count: number }>;
    }

    const blob = await response.blob();
    const csv_content = await blob.text();
    const count = csv_content.split('\n').filter(l => l.trim()).length;
    const finalFilename = filters.filename || `transactions_${new Date().toISOString().split('T')[0]}.csv`;

    // Trigger download
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = finalFilename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);

    // Create log entry
    await exportLogService.createLog({
        filename: finalFilename,
        count,
        csv_content,
        transactionIds: filters.ids
    }).catch(err => console.error('Failed to log export', err));
  },
};

export const exportLogService = {
  async getAll(): Promise<ApiExportLog[]> {
    return api.get('/export-log');
  },

  /** The entry as QIF or CSV (CSV generated from several accounts comes as one file per account). */
  async getFiles(id: number, format: 'qif' | 'csv', opts: { dateFormat: string; decimalSeparator: string }):
    Promise<{ files: { filename: string; content: string }[] }> {
    const qs = new URLSearchParams({ format, ...opts });
    return api.get(`/export-log/${id}/files?${qs}`);
  },

  async createLog(data: { filename: string; count: number; csv_content: string; transactionIds?: number[] }): Promise<{ id: number }> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/export-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error('Failed to create log');
    return response.json();
  },

  async getPreview(id: number): Promise<string> {
    const res = await api.get<{ content: string }>(`/export-log/${id}/preview`);
    return res.content;
  },
  
  async deleteLog(id: number): Promise<{ success: boolean }> {
    return api.delete(`/export-log/${id}`);
  },

  async clearAllLogs(): Promise<{ success: boolean }> {
    return api.delete('/export-log');
  }
};

export const budgetService = {
  async getAll(): Promise<BudgetRow[]> {
    return api.get('/budget');
  },

  async save(categoryId: number, data: BudgetInput): Promise<{ message: string }> {
    return api.put(`/budget/${categoryId}`, data);
  },
};

export const scheduledService = {
  async getAll(): Promise<ScheduledItem[]> {
    return api.get('/scheduled');
  },
  async create(data: ScheduledInput): Promise<{ id: number }> {
    return api.post('/scheduled', data);
  },
  async update(id: number, data: ScheduledInput): Promise<{ message: string }> {
    return api.put(`/scheduled/${id}`, data);
  },
  async delete(id: number): Promise<null> {
    return api.delete(`/scheduled/${id}`);
  },
  async post(id: number): Promise<{ posted: number; nextDate: string; finished: boolean }> {
    return api.post(`/scheduled/${id}/post`, {});
  },
  async skip(id: number): Promise<{ posted: number; nextDate: string; finished: boolean }> {
    return api.post(`/scheduled/${id}/skip`, {});
  },
  async postDue(until: string): Promise<{ posted: number }> {
    return api.post('/scheduled/post-due', { until });
  },
  async countDue(until: string): Promise<{ wouldPost: number; items: number }> {
    return api.post('/scheduled/post-due', { until, dryRun: true });
  },
};

export const rulesService = {
  async getAll(): Promise<Rule[]> {
    return api.get('/rules');
  },
  async create(data: RuleInput): Promise<{ id: number }> {
    return api.post('/rules', data);
  },
  async update(id: number, data: RuleInput): Promise<{ message: string }> {
    return api.put(`/rules/${id}`, data);
  },
  async delete(id: number): Promise<null> {
    return api.delete(`/rules/${id}`);
  },
  async apply(dryRun = false): Promise<{ matched: number; updated: number }> {
    return api.post('/rules/apply', { dryRun });
  },
};

export const currencyService = {
  async get(): Promise<{ base: string; rates: Record<string, number> }> {
    return api.get('/currencies');
  },
  async save(base: string, rates: Record<string, number>): Promise<{ message: string }> {
    return api.put('/currencies', { base, rates });
  },
};

export interface StatementFile {
  filename: string;
  format: string;
  accountKey: string;
  accountId: number | null;
  accountName: string | null;
  currency: string;
  periodFrom: string | null;
  periodTo: string | null;
  count: number;
  newCount: number;
  closingBalance: number | null;
  expectedBalance: number | null;
  balanceDiff: number | null;
}

export interface StatementRow {
  id: string;
  date: string;
  amount: number;
  currency: string;
  rawPayee: string;
  bankPayee: string;
  payee: string;
  memo: string;
  accountKey: string;
  accountId: number | null;
  categoryId: number | null;
  transferAccountId: number | null;
  /** saved = exported and in Bridge (locked), gone = exported but deleted in Bridge, dup = possible duplicate */
  status: 'new' | 'saved' | 'gone' | 'dup' | 'older' | 'pair' | 'transfer' | 'transfer_in' | 'exchange';
  include: boolean;
  /** transfer_in: id of the outgoing row */
  pairOf?: string;
  /** saving this row may double an entry in HomeBank; kept when the status changes to transfer */
  warn?: 'dup' | 'gone';
  /** charge + refund: id of the other row, both are saved or none */
  refundOf?: string;
}

export interface StatementParseResult {
  files: StatementFile[];
  rows: StatementRow[];
  errors: { filename: string; error: string }[];
}

export const statementsService = {
  async parse(files: File[], accountMap: Record<string, string>): Promise<StatementParseResult> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const formData = new FormData();
    files.forEach((f) => formData.append('files', f));
    formData.append('accountMap', JSON.stringify(accountMap));
    const response = await fetch(`${API_BASE}/statements/parse`, { method: 'POST', body: formData, credentials: 'include' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Reading statements failed (${response.status})`);
    return data;
  },

  async commit(rows: StatementRow[], accountMap: Record<string, string>, confirmed: boolean): Promise<{ qif: string; filename: string; count: number; needsConfirm?: number }> {
    const API_BASE = import.meta.env.VITE_API_URL || '/api';
    const response = await fetch(`${API_BASE}/statements/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows, accountMap, confirmed }),
      credentials: 'include',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Saving failed (${response.status})`);
    return data;
  },
};
