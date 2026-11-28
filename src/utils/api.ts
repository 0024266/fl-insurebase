import { MortgageRecord } from '../types/mortgage';
import { FloridaZipRecord, BulkUpdateLinksOptions } from '../types/permits';
import { CarrierRecord } from '../types/carrier';
import {
  PendingChangeRequest,
  PendingEntityType,
  PendingChangeAction,
  PendingChangeStatus
} from '../types/pendingChange';
import { getRecordId } from './formatters';
import { getPermitRecordId } from './permitFormatters';

// In-memory Admin session token (never persisted to localStorage or sessionStorage)
let adminBearerToken: string | null = null;

export function setAdminToken(token: string | null) {
  adminBearerToken = token;
}

export function getAdminToken(): string | null {
  return adminBearerToken;
}

function getAuthHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };
  if (adminBearerToken) {
    headers['Authorization'] = `Bearer ${adminBearerToken}`;
  }
  return headers;
}

export interface AuthStatusResponse {
  configured: boolean;
  dbConnected: boolean;
  dbName?: string;
  turnstileSiteKey?: string;
}

let cachedTurnstileSiteKey: string | null | undefined = undefined;

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  try {
    const res = await fetch('/api/auth/status');
    if (!res.ok) return { configured: false, dbConnected: false };
    const data = (await res.json()) as AuthStatusResponse;
    cachedTurnstileSiteKey = data.turnstileSiteKey ? data.turnstileSiteKey.trim() : null;
    return data;
  } catch {
    return { configured: false, dbConnected: false };
  }
}

export async function fetchPublicTurnstileSiteKey(): Promise<string | null> {
  const buildKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();
  if (buildKey) return buildKey;
  if (cachedTurnstileSiteKey !== undefined) return cachedTurnstileSiteKey;
  const status = await fetchAuthStatus();
  return status.turnstileSiteKey ? status.turnstileSiteKey.trim() : null;
}

export async function setupAdminPasscode(passcode: string): Promise<{ token?: string; error?: string }> {
  try {
    const res = await fetch('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode })
    });
    const data = await res.json();
    if (!res.ok) return { error: data.error || 'Failed to configure passcode.' };
    if (data.token) {
      setAdminToken(data.token);
    }
    return { token: data.token };
  } catch {
    return { error: 'Network error connecting to authentication service.' };
  }
}

export async function loginAdminPasscode(passcode: string): Promise<{ token?: string; error?: string }> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode })
    });
    const data = await res.json();
    if (!res.ok) return { error: data.error || 'Invalid admin passcode.' };
    if (data.token) {
      setAdminToken(data.token);
    }
    return { token: data.token };
  } catch {
    return { error: 'Network error connecting to authentication service.' };
  }
}

export async function logoutAdminSession(): Promise<void> {
  try {
    if (adminBearerToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: getAuthHeaders()
      });
    }
  } catch {
    // ignore
  } finally {
    setAdminToken(null);
  }
}

export interface DirectoryRecordsResponse {
  source: 'mongodb';
  dbConnected: boolean;
  dbName?: string;
  mortgages: MortgageRecord[];
  permits: FloridaZipRecord[];
  carriers: CarrierRecord[];
}

let cachedDirectoryPromise: Promise<DirectoryRecordsResponse | null> | null = null;

export function invalidateDirectoryCache(): void {
  cachedDirectoryPromise = null;
}

export function fetchDirectoryFromMongo(forceRefresh = false): Promise<DirectoryRecordsResponse | null> {
  if (!forceRefresh && cachedDirectoryPromise) {
    return cachedDirectoryPromise;
  }
  const fetchPromise = (async () => {
    try {
      const res = await fetch('/api/records', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as DirectoryRecordsResponse;
        if (data && data.source === 'mongodb' && data.dbConnected) {
          return {
            ...data,
            mortgages: Array.isArray(data.mortgages) ? data.mortgages : [],
            permits: Array.isArray(data.permits) ? data.permits : [],
            carriers: Array.isArray(data.carriers) ? data.carriers : []
          };
        }
      }
    } catch {
      // ignore local fetch error and try live MongoDB Worker endpoint
    }
    try {
      const remoteRes = await fetch('https://fl-insurebase.info-dir.workers.dev/api/records', {
        cache: 'no-store'
      });
      if (remoteRes.ok) {
        const remoteData = (await remoteRes.json()) as DirectoryRecordsResponse;
        if (remoteData && remoteData.source === 'mongodb' && remoteData.dbConnected) {
          return {
            ...remoteData,
            mortgages: Array.isArray(remoteData.mortgages) ? remoteData.mortgages : [],
            permits: Array.isArray(remoteData.permits) ? remoteData.permits : [],
            carriers: Array.isArray(remoteData.carriers) ? remoteData.carriers : []
          };
        }
      }
    } catch {
      // ignore
    }
    cachedDirectoryPromise = null;
    return null;
  })();

  cachedDirectoryPromise = fetchPromise;
  return fetchPromise;
}

// --- Mortgage API Sync Helpers ---
export async function syncCreateMortgage(record: MortgageRecord): Promise<boolean> {
  try {
    const recordId = getRecordId(record);
    const res = await fetch('/api/mortgages', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ ...record, recordId })
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncUpdateMortgage(id: string, record: MortgageRecord): Promise<boolean> {
  try {
    const res = await fetch(`/api/mortgages/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify({ ...record, recordId: id })
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncDeleteMortgage(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/mortgages/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncBatchMortgages(
  records: MortgageRecord[],
  mode: 'merge' | 'replace'
): Promise<boolean> {
  try {
    const payloadRecords = records.map((r) => ({
      ...r,
      recordId: getRecordId(r)
    }));
    const res = await fetch('/api/mortgages/batch', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ records: payloadRecords, mode })
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

// --- Florida Permits API Sync Helpers ---
export async function syncCreatePermit(record: FloridaZipRecord): Promise<boolean> {
  try {
    const recordId = getPermitRecordId(record);
    const res = await fetch('/api/permits', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ ...record, recordId })
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncUpdatePermit(id: string, record: FloridaZipRecord): Promise<boolean> {
  try {
    const res = await fetch(`/api/permits/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify({ ...record, recordId: id })
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncDeletePermit(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/permits/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncBulkUpdatePermits(options: BulkUpdateLinksOptions): Promise<boolean> {
  try {
    const res = await fetch('/api/permits/bulk-links', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(options)
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncBatchPermits(
  records: FloridaZipRecord[],
  mode: 'merge' | 'replace'
): Promise<boolean> {
  try {
    const payloadRecords = records.map((r) => ({
      ...r,
      recordId: getPermitRecordId(r)
    }));
    const res = await fetch('/api/permits/batch', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ records: payloadRecords, mode })
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

// --- Insurance Carriers API Sync Helpers ---
export async function syncCreateCarrier(record: CarrierRecord): Promise<boolean> {
  try {
    const res = await fetch('/api/carriers', {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(record)
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncUpdateCarrier(id: string, record: CarrierRecord): Promise<boolean> {
  try {
    const res = await fetch(`/api/carriers/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify(record)
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncDeleteCarrier(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/carriers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (res.ok) invalidateDirectoryCache();
    return res.ok;
  } catch {
    return false;
  }
}

// --- Pending Changes & Admin Approval Workflow API Helpers ---
export interface SubmitPendingChangePayload {
  entityType: PendingEntityType;
  action: PendingChangeAction;
  recordId?: string;
  entityName: string;
  targetField?: string;
  currentRecord?: Record<string, any> | null;
  proposedChanges: Record<string, any>;
  submitterName?: string;
  sourceReference?: string;
  turnstileToken?: string;
}

export async function fetchPendingChanges(params?: {
  status?: PendingChangeStatus | 'all';
  entityType?: PendingEntityType | 'all';
  recordId?: string;
  throwOnError?: boolean;
}): Promise<PendingChangeRequest[]> {
  try {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.entityType && params.entityType !== 'all') qs.set('entityType', params.entityType);
    if (params?.recordId) qs.set('recordId', params.recordId);

    const queryStr = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetch(`/api/pending-changes${queryStr}`, {
      headers: getAuthHeaders(),
      cache: 'no-store'
    });
    if (!res.ok) {
      if (params?.throwOnError) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to load pending changes from database.');
      }
      return [];
    }
    const data = await res.json();
    return Array.isArray(data.items) ? data.items : [];
  } catch (err) {
    if (params?.throwOnError) {
      throw err instanceof Error ? err : new Error('Network error while loading pending changes.');
    }
    return [];
  }
}

export async function submitPendingChange(
  payload: SubmitPendingChangePayload
): Promise<{ ok: boolean; request?: PendingChangeRequest; error?: string }> {
  try {
    const res = await fetch('/api/pending-changes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || 'Failed to submit pending change request.' };
    }
    return { ok: true, request: data.request };
  } catch {
    return { ok: false, error: 'Network error while submitting change request.' };
  }
}

export async function approvePendingChange(
  id: string,
  options?: { approvedFields?: string[]; reviewNote?: string }
): Promise<{
  ok: boolean;
  updatedRecord?: any;
  request?: PendingChangeRequest;
  error?: string;
}> {
  try {
    const res = await fetch(`/api/pending-changes/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(options || {})
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || 'Failed to approve change request.' };
    }
    invalidateDirectoryCache();
    return { ok: true, updatedRecord: data.updatedRecord, request: data.request };
  } catch {
    return { ok: false, error: 'Network error while approving change request.' };
  }
}

export async function rejectPendingChange(
  id: string,
  reviewNote?: string
): Promise<{ ok: boolean; request?: PendingChangeRequest; error?: string }> {
  try {
    const res = await fetch(`/api/pending-changes/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ reviewNote: reviewNote || '' })
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || 'Failed to reject change request.' };
    }
    return { ok: true, request: data.request };
  } catch {
    return { ok: false, error: 'Network error while rejecting change request.' };
  }
}

