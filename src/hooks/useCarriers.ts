import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  CarrierRecord,
  CarrierLobFilter,
  CarrierSortOption,
  CarrierStats
} from '../types/carrier';
import {
  isNoCcFeeCarrier,
  classifyCcFee,
  generateCarrierSlug
} from '../utils/carrierFormatters';
import {
  fetchDirectoryFromMongo,
  invalidateDirectoryCache,
  syncCreateCarrier,
  syncUpdateCarrier,
  syncDeleteCarrier
} from '../utils/api';

const STORAGE_KEY = 'agency_carriers_db';
const DELETED_IDS_KEY = 'agency_carriers_deleted_ids';

export function useCarriers(
  onToast?: (title: string, desc?: string, type?: 'success' | 'info' | 'error') => void
) {
  const [records, setRecords] = useState<CarrierRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lobFilter, setLobFilter] = useState<CarrierLobFilter>('all');
  const [citizensTakeoutOnly, setCitizensTakeoutOnly] = useState<boolean>(false);
  const [noCcFeeOnly, setNoCcFeeOnly] = useState<boolean>(false);
  const [sortOption, setSortOption] = useState<CarrierSortOption>('name_asc');
  const [selectedId, setSelectedId] = useState<string>(() => {
    try {
      if (typeof window !== 'undefined') {
        const match = window.location.pathname.match(/^\/(?:carriers|carrier)\/([^/]+)/i);
        if (match && match[1]) return decodeURIComponent(match[1]);
      }
    } catch {
      // ignore
    }
    return '';
  });

  const mountedRef = useRef(true);

  const loadRecords = useCallback(async (forceRefresh = false) => {
    setIsLoading(true);
    setLoadError(null);
    if (forceRefresh) {
      invalidateDirectoryCache();
    }
    try {
      const res = await fetchDirectoryFromMongo(forceRefresh);
      if (!mountedRef.current) return;
      if (res && res.source === 'mongodb' && Array.isArray(res.carriers)) {
        setRecords(res.carriers);
      } else {
        setLoadError('Unable to load carrier shortcuts from the database.');
      }
    } catch {
      if (!mountedRef.current) return;
      setLoadError('Unable to load carrier shortcuts from the database.');
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  // Load records from MongoDB database on page load
  useEffect(() => {
    mountedRef.current = true;
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(DELETED_IDS_KEY);
    } catch {
      // ignore
    }
    loadRecords(false);
    return () => {
      mountedRef.current = false;
    };
  }, [loadRecords]);

  const refreshRecords = useCallback(() => {
    loadRecords(true);
  }, [loadRecords]);

  // Precomputed lowercase & phone-digit search index per carrier ID
  const searchIndexMap = useMemo(() => {
    const map = new Map<string, { normalizedText: string; compactText: string; phoneDigits: string }>();
    for (const rec of records) {
      const textFields = [
        rec.Carrier,
        rec.OtherNames,
        rec.Notes,
        rec.CC_Fee,
        rec.ForAgents,
        rec.CustomerServicePhone,
        rec.CustomerServiceEmail,
        rec.ClaimsPhone,
        rec.ClaimsEmail,
        rec.PublicWebsite
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      const normalizedText = textFields
        .replace(/property\s*&\s*casualty/g, 'property & casualty p&c')
        .replace(/\s+/g, ' ');
      const compactText = normalizedText.replace(/[^a-z0-9]/g, '');
      const phoneDigits = [
        rec.ForAgents,
        rec.CustomerServicePhone,
        rec.ClaimsPhone
      ]
        .filter(Boolean)
        .join('')
        .replace(/\D/g, '');

      map.set(rec.id, { normalizedText, compactText, phoneDigits });
    }
    return map;
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const compactQuery = q.replace(/[^a-z0-9]/g, '');

    const filtered = records.filter((rec) => {
      // 1. Line of Business filter
      if (lobFilter !== 'all') {
        if (!rec[lobFilter]) return false;
      }

      // 2. Citizens Takeout toggle
      if (citizensTakeoutOnly && !rec.CitizensTakeout) {
        return false;
      }

      // 3. No CC Fee toggle
      if (noCcFeeOnly && !isNoCcFeeCarrier(rec)) {
        return false;
      }

      // 4. Instant Search using precomputed index
      if (q) {
        const indexed = searchIndexMap.get(rec.id);
        if (!indexed) return false;

        const matchesText =
          indexed.normalizedText.includes(q) ||
          (compactQuery.length >= 2 && indexed.compactText.includes(compactQuery));

        const matchesPhoneDigits =
          qDigits.length >= 3 && indexed.phoneDigits.includes(qDigits);

        if (!matchesText && !matchesPhoneDigits) {
          return false;
        }
      }

      return true;
    });

    // Sort results
    return [...filtered].sort((a, b) => {
      if (sortOption === 'name_desc') {
        return b.Carrier.localeCompare(a.Carrier);
      }
      if (sortOption === 'cc_fee_asc') {
        const rank = (r: CarrierRecord) => {
          const cat = classifyCcFee(r.CC_Fee);
          if (cat === 'no_fee') return 0;
          if (cat === 'surcharge') return 1;
          return 2;
        };
        const diff = rank(a) - rank(b);
        if (diff !== 0) return diff;
        return a.Carrier.localeCompare(b.Carrier);
      }
      if (sortOption === 'takeout_first') {
        if (a.CitizensTakeout !== b.CitizensTakeout) {
          return a.CitizensTakeout ? -1 : 1;
        }
        return a.Carrier.localeCompare(b.Carrier);
      }
      return a.Carrier.localeCompare(b.Carrier);
    });
  }, [records, searchIndexMap, searchQuery, lobFilter, citizensTakeoutOnly, noCcFeeOnly, sortOption]);

  const stats: CarrierStats = useMemo(() => {
    let noFeeCount = 0;
    let citizensTakeoutCount = 0;
    let homeCount = 0;
    let autoCount = 0;
    let floodCount = 0;
    let commercialCount = 0;

    for (const r of records) {
      if (isNoCcFeeCarrier(r)) noFeeCount++;
      if (r.CitizensTakeout) citizensTakeoutCount++;
      if (r.Home) homeCount++;
      if (r.Auto) autoCount++;
      if (r.Flood) floodCount++;
      if (r.Commercial) commercialCount++;
    }

    return {
      total: records.length,
      filteredCount: filteredRecords.length,
      noFeeCount,
      citizensTakeoutCount,
      homeCount,
      autoCount,
      floodCount,
      commercialCount
    };
  }, [records, filteredRecords.length]);

  const selectedRecord = useMemo(
    () => records.find((r) => r.id === selectedId) || null,
    [records, selectedId]
  );

  // Admin CRUD Operations
  const createRecord = useCallback(
    (data: Omit<CarrierRecord, 'id' | 'LastUpdated'>): string => {
      const existingIds = new Set(records.map((r) => r.id));
      const newId = generateCarrierSlug(data.Carrier, existingIds);
      const previousSelectedId = selectedId;
      const today = new Date().toISOString().split('T')[0];
      const newRecord: CarrierRecord = {
        ...data,
        id: newId,
        LastUpdated: today,
        LastUpdatedBy: data.LastUpdatedBy || 'Admin'
      };
      setRecords((prev) => [newRecord, ...prev]);
      syncCreateCarrier(newRecord).then((ok) => {
        if (!ok) {
          setRecords((prev) => prev.filter((rec) => rec.id !== newId));
          setSelectedId(previousSelectedId);
          if (onToast) {
            onToast('Database Sync Error', `Could not save "${newRecord.Carrier}" to MongoDB. Changes were reverted.`, 'error');
          }
        }
      });
      return newId;
    },
    [records, selectedId, onToast]
  );

  const updateRecord = useCallback(
    (id: string, data: Omit<CarrierRecord, 'id' | 'LastUpdated'>) => {
      const existing = records.find((rec) => rec.id === id);
      if (!existing) return;
      const today = new Date().toISOString().split('T')[0];
      const updated: CarrierRecord = {
        ...existing,
        ...data,
        id,
        LastUpdated: today,
        LastUpdatedBy: data.LastUpdatedBy || 'Admin'
      };
      setRecords((prev) => prev.map((rec) => (rec.id === id ? updated : rec)));
      syncUpdateCarrier(id, updated).then((ok) => {
        if (!ok) {
          setRecords((prev) => prev.map((rec) => (rec.id === id ? existing : rec)));
          if (onToast) {
            onToast('Database Sync Error', `Could not update "${updated.Carrier}" in MongoDB. Changes were reverted.`, 'error');
          }
        }
      });
    },
    [records, onToast]
  );

  const applyApprovedRecord = useCallback((approvedRecord: CarrierRecord) => {
    const targetId = approvedRecord.id;
    if (!targetId) return;
    setRecords((prev) => {
      const exists = prev.some((rec) => rec.id === targetId);
      if (exists) {
        return prev.map((rec) => (rec.id === targetId ? { ...rec, ...approvedRecord } : rec));
      }
      return [approvedRecord, ...prev];
    });
  }, []);

  const deleteRecord = useCallback(
    (id: string) => {
      const previousRecords = records;
      const previousSelectedId = selectedId;
      setRecords((prev) => prev.filter((r) => r.id !== id));
      if (selectedId === id) {
        setSelectedId('');
      }
      syncDeleteCarrier(id).then((ok) => {
        if (ok) {
          if (onToast) {
            onToast('Carrier Deleted', 'Carrier record removed from MongoDB.', 'info');
          }
        } else {
          setRecords(previousRecords);
          setSelectedId(previousSelectedId);
          if (onToast) {
            onToast('Database Sync Error', 'Could not delete carrier from MongoDB. Changes were reverted.', 'error');
          }
        }
      });
    },
    [records, selectedId, onToast]
  );

  const exportData = useCallback(
    (format: 'json' | 'csv') => {
      const timestamp = new Date().toISOString().slice(0, 10);
      if (format === 'json') {
        const blob = new Blob([JSON.stringify(records, null, 2)], {
          type: 'application/json'
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `insurance_carriers_${timestamp}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } else {
        const headers = [
          'Carrier',
          'AgentPortalLogin',
          'ForAgents',
          'Payments',
          'PublicWebsite',
          'OtherNames',
          'ClaimsPhone',
          'ClaimsEmail',
          'CustomerServicePhone',
          'CustomerServiceEmail',
          'CC_Fee',
          'Notes',
          'Personal',
          'Commercial',
          'Auto',
          'Home',
          'Liability',
          'Health',
          'Flood',
          'CitizensTakeout'
        ];
        const escapeCsv = (val: unknown) => {
          if (typeof val === 'boolean') return val ? 'True' : 'False';
          const str = String(val ?? '');
          if (str.includes(',') || str.includes('"') || str.includes('\n')) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        };
        const rows = records.map((r) =>
          headers.map((h) => escapeCsv(r[h as keyof CarrierRecord])).join(',')
        );
        const csvContent = [headers.join(','), ...rows].join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `insurance_carriers_${timestamp}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
      if (onToast) {
        onToast(
          'Export Complete',
          `Exported ${records.length} insurance carriers (${format.toUpperCase()}).`,
          'success'
        );
      }
    },
    [records, onToast]
  );

  const resetFilters = useCallback(() => {
    setSearchQuery('');
    setLobFilter('all');
    setCitizensTakeoutOnly(false);
    setNoCcFeeOnly(false);
  }, []);

  return {
    records,
    isLoading,
    loadError,
    refreshRecords,
    filteredRecords,
    searchQuery,
    setSearchQuery,
    lobFilter,
    setLobFilter,
    citizensTakeoutOnly,
    setCitizensTakeoutOnly,
    noCcFeeOnly,
    setNoCcFeeOnly,
    sortOption,
    setSortOption,
    selectedId,
    setSelectedId,
    selectedRecord,
    stats,
    createRecord,
    updateRecord,
    applyApprovedRecord,
    deleteRecord,
    exportData,
    resetFilters
  };
}
