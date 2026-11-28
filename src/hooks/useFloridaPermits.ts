import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  FloridaZipRecord,
  PermitTerrainFilter,
  PermitSortOption,
  PermitStats,
  BulkUpdateLinksOptions
} from '../types/permits';
import {
  getPermitRecordId,
  formatZipCode,
  buildPermitSearchText,
  matchesPermitSearch,
  deduplicatePermitRecords,
  generatePermitObjectId
} from '../utils/permitFormatters';
import { formatCurrentTimestamp } from '../utils/formatters';
import {
  fetchDirectoryFromMongo,
  invalidateDirectoryCache,
  syncCreatePermit,
  syncUpdatePermit,
  syncDeletePermit,
  syncBulkUpdatePermits,
  syncBatchPermits
} from '../utils/api';

const PERMIT_STORAGE_KEY = 'agency_fl_permits_db';

export function useFloridaPermits(
  addToast: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void
) {
  const [records, setRecords] = useState<FloridaZipRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Selected Record ID (initializes from URL /property/:id if deep-linked, else empty for list view)
  const [selectedId, setSelectedId] = useState<string>(() => {
    try {
      if (typeof window !== 'undefined') {
        const match = window.location.pathname.match(/^\/(?:property|permits|fl-property)\/([^/]+)/i);
        if (match && match[1]) return decodeURIComponent(match[1]);
      }
    } catch {
      // ignore
    }
    return '';
  });

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedQuery, setDebouncedQuery] = useState<string>('');
  const [countyFilter, setCountyFilter] = useState<string>('ALL');
  const [cityFilter, setCityFilter] = useState<string>('ALL');
  const [terrainFilter, setTerrainFilter] = useState<PermitTerrainFilter>('all');
  const [hasCityPermitOnly, setHasCityPermitOnly] = useState<boolean>(false);
  const [hasCountyPermitOnly, setHasCountyPermitOnly] = useState<boolean>(false);
  const [sortOption, setSortOption] = useState<PermitSortOption>('zip_asc');

  // Pagination state
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Debounce search query
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 180);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  // Reset to page 1 whenever filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedQuery, countyFilter, cityFilter, terrainFilter, hasCityPermitOnly, hasCountyPermitOnly, sortOption, pageSize]);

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
      if (res && res.source === 'mongodb' && Array.isArray(res.permits)) {
        setRecords(deduplicatePermitRecords(res.permits));
      } else {
        setLoadError('Unable to load Florida property records from the database.');
      }
    } catch {
      if (!mountedRef.current) return;
      setLoadError('Unable to load Florida property records from the database.');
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
      localStorage.removeItem(PERMIT_STORAGE_KEY);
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

  // Unique list of Florida Counties for the dropdown
  const uniqueCounties = useMemo(() => {
    const countySet = new Set<string>();
    records.forEach(r => {
      const c = (r.County || '').trim().toUpperCase();
      if (c) countySet.add(c);
    });
    return Array.from(countySet).sort();
  }, [records]);

  // Available cities filtered by selected county (or all cities if ALL counties)
  const availableCities = useMemo(() => {
    const citySet = new Set<string>();
    records.forEach(r => {
      const city = (r.City || '').trim().toUpperCase();
      const county = (r.County || '').trim().toUpperCase();
      if (!city) return;
      if (countyFilter === 'ALL' || county === countyFilter.toUpperCase()) {
        citySet.add(city);
      }
    });
    return Array.from(citySet).sort();
  }, [records, countyFilter]);

  // All unique Florida municipalities/cities across the entire database
  const allCities = useMemo(() => {
    const citySet = new Set<string>();
    records.forEach(r => {
      const city = (r.City || '').trim().toUpperCase();
      if (city) citySet.add(city);
    });
    return Array.from(citySet).sort();
  }, [records]);

  // Safe county setter that validates cityFilter
  const handleSetCountyFilter = useCallback((newCounty: string) => {
    setCountyFilter(newCounty);
    if (newCounty !== 'ALL' && cityFilter !== 'ALL') {
      const isValidInNewCounty = records.some(
        r =>
          (r.County || '').trim().toUpperCase() === newCounty.toUpperCase() &&
          (r.City || '').trim().toUpperCase() === cityFilter.toUpperCase()
      );
      if (!isValidInNewCounty) {
        setCityFilter('ALL');
      }
    }
  }, [records, cityFilter]);

  // Precomputed lowercase search index (includes ISO PPC / Wind Zone / BCEGS / CSP ratings)
  const searchIndexMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const record of records) {
      map.set(getPermitRecordId(record), buildPermitSearchText(record));
    }
    return map;
  }, [records]);

  // Filter and Sort records
  const filteredRecords = useMemo(() => {
    const searchTokens = debouncedQuery
      ? debouncedQuery.toLowerCase().trim().split(/\s+/).filter(Boolean)
      : [];

    return records
      .filter(record => {
        // Multi-term search using precomputed index
        if (searchTokens.length > 0) {
          const indexed = searchIndexMap.get(getPermitRecordId(record));
          if (indexed) {
            for (let i = 0; i < searchTokens.length; i++) {
              if (!indexed.includes(searchTokens[i])) return false;
            }
          } else if (!matchesPermitSearch(record, debouncedQuery)) {
            return false;
          }
        }

        // County filter
        if (countyFilter !== 'ALL') {
          const recCounty = (record.County || '').trim().toUpperCase();
          if (recCounty !== countyFilter.toUpperCase()) {
            return false;
          }
        }

        // City filter
        if (cityFilter !== 'ALL') {
          const recCity = (record.City || '').trim().toUpperCase();
          if (recCity !== cityFilter.toUpperCase()) {
            return false;
          }
        }

        // Terrain filter
        if (terrainFilter !== 'all') {
          const recTerrain = (record.Terrain || '').trim().toUpperCase();
          if (recTerrain !== terrainFilter.toUpperCase()) {
            return false;
          }
        }

        // Quick filters
        if (hasCityPermitOnly && (!record.PermitByCity || !record.PermitByCity.trim())) {
          return false;
        }
        if (hasCountyPermitOnly && (!record.PermitByCounty || !record.PermitByCounty.trim())) {
          return false;
        }

        return true;
      })
      .sort((a, b) => {
        const zipA = Number(a.zip) || 0;
        const zipB = Number(b.zip) || 0;
        const cityA = (a.City || '').toLowerCase();
        const cityB = (b.City || '').toLowerCase();
        const countyA = (a.County || '').toLowerCase();
        const countyB = (b.County || '').toLowerCase();

        if (sortOption === 'zip_asc') return zipA - zipB;
        if (sortOption === 'zip_desc') return zipB - zipA;
        if (sortOption === 'city_asc') return cityA.localeCompare(cityB);
        if (sortOption === 'city_desc') return cityB.localeCompare(cityA);
        if (sortOption === 'county_asc') return countyA.localeCompare(countyB) || zipA - zipB;
        if (sortOption === 'county_desc') return countyB.localeCompare(countyA) || zipA - zipB;
        return 0;
      });
  }, [records, searchIndexMap, debouncedQuery, countyFilter, cityFilter, terrainFilter, hasCityPermitOnly, hasCountyPermitOnly, sortOption]);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const paginatedRecords = useMemo(() => {
    const startIndex = (safeCurrentPage - 1) * pageSize;
    return filteredRecords.slice(startIndex, startIndex + pageSize);
  }, [filteredRecords, safeCurrentPage, pageSize]);

  // Selected Record
  const selectedRecord = useMemo(() => {
    if (!selectedId) return filteredRecords[0] || null;
    return records.find(r => getPermitRecordId(r) === selectedId) || filteredRecords[0] || null;
  }, [records, selectedId, filteredRecords]);

  // Stats
  const stats: PermitStats = useMemo(() => {
    let hasCityPermitCount = 0;
    let hasCountyPermitCount = 0;
    let terrainCCount = 0;
    let terrainBCount = 0;

    records.forEach(r => {
      if (r.PermitByCity && r.PermitByCity.trim()) hasCityPermitCount++;
      if (r.PermitByCounty && r.PermitByCounty.trim()) hasCountyPermitCount++;
      if ((r.Terrain || '').toUpperCase() === 'C') terrainCCount++;
      if ((r.Terrain || '').toUpperCase() === 'B') terrainBCount++;
    });

    return {
      total: records.length,
      filteredCount: filteredRecords.length,
      hasCityPermitCount,
      hasCountyPermitCount,
      terrainCCount,
      terrainBCount,
      uniqueCountiesCount: uniqueCounties.length
    };
  }, [records, filteredRecords, uniqueCounties]);

  // CRUD: Create
  const createRecord = useCallback((newRecordData: Omit<FloridaZipRecord, '_id'>) => {
    const newId = generatePermitObjectId();
    const previousSelectedId = selectedId;
    const newRecord: FloridaZipRecord = {
      ...newRecordData,
      _id: { $oid: newId },
      zip: formatZipCode(newRecordData.zip),
      City: (newRecordData.City || '').trim(),
      County: (newRecordData.County || '').trim().toUpperCase(),
      State: (newRecordData.State || 'FL').trim().toUpperCase(),
      LastUpdated: formatCurrentTimestamp(),
      LastUpdatedBy: newRecordData.LastUpdatedBy || 'Admin'
    };

    setRecords(prev => [newRecord, ...prev]);
    setSelectedId(newId);
    syncCreatePermit(newRecord).then((ok) => {
      if (ok) {
        addToast('Permit Record Created', `ZIP ${newRecord.zip} (${newRecord.City}) added and synced to MongoDB.`, 'success');
      } else {
        setRecords(prev => prev.filter(item => getPermitRecordId(item) !== newId));
        setSelectedId(previousSelectedId);
        addToast('Database Sync Error', `Could not save ZIP ${newRecord.zip} to MongoDB. Changes were reverted.`, 'error');
      }
    });
    return newId;
  }, [selectedId, addToast]);

  // CRUD: Update
  const updateRecord = useCallback((id: string, updatedFields: Partial<FloridaZipRecord>) => {
    const existing = records.find(item => getPermitRecordId(item) === id);
    if (!existing) return;

    const updated: FloridaZipRecord = {
      ...existing,
      ...updatedFields,
      zip: updatedFields.zip !== undefined ? formatZipCode(updatedFields.zip) : existing.zip,
      City: updatedFields.City !== undefined ? updatedFields.City.trim() : existing.City,
      County: updatedFields.County !== undefined ? updatedFields.County.trim().toUpperCase() : existing.County,
      LastUpdated: formatCurrentTimestamp(),
      LastUpdatedBy: updatedFields.LastUpdatedBy || 'Admin'
    };

    setRecords(prev =>
      prev.map(item => (getPermitRecordId(item) === id ? updated : item))
    );

    syncUpdatePermit(id, updated).then((ok) => {
      if (ok) {
        addToast('Permit Record Updated', 'Changes saved and synced to MongoDB.', 'success');
      } else {
        setRecords(prev =>
          prev.map(item => (getPermitRecordId(item) === id ? existing : item))
        );
        addToast('Database Sync Error', 'Could not save permit changes to MongoDB. Changes were reverted.', 'error');
      }
    });
  }, [records, addToast]);

  // Local upsert for already-approved records saved via /api/pending-changes/:id/approve
  const applyApprovedRecord = useCallback((approvedRecord: FloridaZipRecord) => {
    const targetId = getPermitRecordId(approvedRecord);
    if (!targetId) return;
    setRecords(prev => {
      const exists = prev.some(item => getPermitRecordId(item) === targetId);
      if (exists) {
        return prev.map(item => (getPermitRecordId(item) === targetId ? { ...item, ...approvedRecord } : item));
      }
      return [approvedRecord, ...prev];
    });
  }, []);

  // CRUD: Delete
  const deleteRecord = useCallback((id: string) => {
    const previousRecords = records;
    const previousSelectedId = selectedId;
    const itemToDelete = records.find(r => getPermitRecordId(r) === id);
    setRecords(prev => {
      const remaining = prev.filter(r => getPermitRecordId(r) !== id);
      if (selectedId === id) {
        setSelectedId(remaining.length > 0 ? getPermitRecordId(remaining[0]) : '');
      }
      return remaining;
    });
    syncDeletePermit(id).then((ok) => {
      if (ok) {
        addToast('Record Deleted', `ZIP ${itemToDelete?.zip || ''} removed from MongoDB.`, 'info');
      } else {
        setRecords(previousRecords);
        setSelectedId(previousSelectedId);
        addToast('Database Sync Error', 'Could not delete permit record from MongoDB. Changes were reverted.', 'error');
      }
    });
  }, [records, selectedId, addToast]);

  // Bulk update links across multiple records matching criteria
  const bulkUpdateLinks = useCallback(
    (options: BulkUpdateLinksOptions): number => {
      const {
        scope,
        targetCity,
        targetCounty,
        customZips,
        selectedRecordIds,
        updatePaLink,
        newPaLink,
        updateCountyPermitLink,
        newCountyPermitLink,
        updateCityPermitLink,
        newCityPermitLink,
        onlyIfEmpty
      } = options;

      const normCity = (targetCity || '').trim().toUpperCase();
      const normCounty = (targetCounty || '').trim().toUpperCase();
      const zipsSet = new Set((customZips || []).map(z => formatZipCode(z)));
      const idsSet = selectedRecordIds && selectedRecordIds.length > 0 ? new Set(selectedRecordIds) : null;

      let changedCount = 0;

      const nextRecords = records.map(rec => {
        const recId = getPermitRecordId(rec);
        if (idsSet && !idsSet.has(recId)) {
          return rec;
        }

        const recCity = (rec.City || '').trim().toUpperCase();
        const recCounty = (rec.County || '').trim().toUpperCase();
        const recZip = formatZipCode(rec.zip);

        // Evaluate scope match
        let matches = false;
        if (scope === 'city') {
          matches = normCity ? recCity === normCity : false;
        } else if (scope === 'county') {
          matches = normCounty ? recCounty === normCounty : false;
        } else if (scope === 'city_and_county') {
          matches =
            (normCity ? recCity === normCity : true) &&
            (normCounty ? recCounty === normCounty : true);
        } else if (scope === 'zips') {
          matches = zipsSet.has(recZip);
        } else if (scope === 'filtered') {
          matches = idsSet ? idsSet.has(recId) : true;
        }

        if (!matches) {
          return rec;
        }

        let recChanged = false;
        let paLink = rec.PAlink;
        let countyPermit = rec.PermitByCounty;
        let cityPermit = rec.PermitByCity;

        if (updatePaLink) {
          const trimmed = (newPaLink || '').trim();
          const val = trimmed ? trimmed : null;
          if (!onlyIfEmpty || !paLink) {
            if (paLink !== val) {
              paLink = val;
              recChanged = true;
            }
          }
        }

        if (updateCountyPermitLink) {
          const trimmed = (newCountyPermitLink || '').trim();
          const val = trimmed ? trimmed : null;
          if (!onlyIfEmpty || !countyPermit) {
            if (countyPermit !== val) {
              countyPermit = val;
              recChanged = true;
            }
          }
        }

        if (updateCityPermitLink) {
          const trimmed = (newCityPermitLink || '').trim();
          const val = trimmed ? trimmed : null;
          if (!onlyIfEmpty || !cityPermit) {
            if (cityPermit !== val) {
              cityPermit = val;
              recChanged = true;
            }
          }
        }

        if (recChanged) {
          changedCount++;
          return {
            ...rec,
            PAlink: paLink,
            PermitByCounty: countyPermit,
            PermitByCity: cityPermit,
            LastUpdated: formatCurrentTimestamp(),
            LastUpdatedBy: 'Admin'
          };
        }

        return rec;
      });

      const previousRecords = records;
      setRecords(nextRecords);

      syncBulkUpdatePermits(options).then((ok) => {
        if (ok) {
          addToast(
            'Bulk Link Update Applied',
            `Successfully updated and synced portal links for ${changedCount} record${changedCount === 1 ? '' : 's'} to MongoDB.`,
            'success'
          );
        } else {
          setRecords(previousRecords);
          addToast(
            'Database Sync Error',
            'Could not save bulk link updates to MongoDB. Changes were reverted.',
            'error'
          );
        }
      });

      return changedCount;
    },
    [records, addToast]
  );

  // Reset search and filters (safe for public & regular use - preserves imported records)
  const resetFilters = useCallback(() => {
    setSearchQuery('');
    setCountyFilter('ALL');
    setCityFilter('ALL');
    setTerrainFilter('all');
    setHasCityPermitOnly(false);
    setHasCountyPermitOnly(false);
    setSortOption('zip_asc');
    setCurrentPage(1);
    if (records.length > 0) {
      setSelectedId(getPermitRecordId(records[0]));
    }
    addToast('View Refreshed', 'Search query and filters cleared.', 'info');
  }, [records, addToast]);

  // Export Data (JSON or CSV)
  const exportData = useCallback((format: 'json' | 'csv') => {
    if (format === 'json') {
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(records, null, 2));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', dataStr);
      downloadAnchor.setAttribute('download', `florida_permits_appraisers_${new Date().toISOString().slice(0, 10)}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      addToast('Permits JSON Exported', 'Dataset exported as JSON file.', 'success');
    } else {
      const headers = ['ZIP', 'City', 'County', 'State', 'PropertyAppraiser_URL', 'PermitByCounty_URL', 'PermitByCity_URL', 'Latitude', 'Longitude', 'WindTerrain', 'LastUpdated', 'RecordID'];
      const rows = records.map(r => [
        `"${formatZipCode(r.zip)}"`,
        `"${(r.City || '').replace(/"/g, '""')}"`,
        `"${(r.County || '').replace(/"/g, '""')}"`,
        `"${(r.State || 'FL').replace(/"/g, '""')}"`,
        `"${(r.PAlink || '').replace(/"/g, '""')}"`,
        `"${(r.PermitByCounty || '').replace(/"/g, '""')}"`,
        `"${(r.PermitByCity || '').replace(/"/g, '""')}"`,
        `"${r.lat ?? ''}"`,
        `"${r.long ?? ''}"`,
        `"${(r.Terrain || '').replace(/"/g, '""')}"`,
        `"${(r.LastUpdated || '').replace(/"/g, '""')}"`,
        `"${getPermitRecordId(r)}"`
      ]);

      const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent([headers.join(','), ...rows.map(e => e.join(','))].join('\n'));
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', csvContent);
      downloadAnchor.setAttribute('download', `florida_permits_appraisers_${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      addToast('Permits CSV Exported', 'Dataset exported as CSV spreadsheet.', 'success');
    }
  }, [records, addToast]);

  // Import Data (merge or replace)
  const importRecords = useCallback((incoming: FloridaZipRecord[], mode: 'merge' | 'replace') => {
    const valid = incoming.filter(r => r && (r.zip || r.City));
    if (valid.length === 0) {
      addToast('Import Failed', 'No valid Florida ZIP / permit records found in file.', 'error');
      return;
    }

    const sanitized = deduplicatePermitRecords(valid);

    const previousRecords = records;
    const previousSelectedId = selectedId;

    if (mode === 'replace') {
      setRecords(sanitized);
      if (sanitized.length > 0) {
        setSelectedId(getPermitRecordId(sanitized[0]));
      }
      setCurrentPage(1);
      syncBatchPermits(sanitized, 'replace').then((ok) => {
        if (ok) {
          addToast('Import Successful', `Replaced and synced permit directory with ${sanitized.length} records to MongoDB.`, 'success');
        } else {
          setRecords(previousRecords);
          setSelectedId(previousSelectedId);
          addToast('Database Sync Error', 'Changes were reverted because MongoDB sync failed.', 'error');
        }
      });
    } else {
      // Merge mode
      const merged = deduplicatePermitRecords([...records, ...sanitized]);
      setRecords(merged);
      syncBatchPermits(sanitized, 'merge').then((ok) => {
        if (ok) {
          addToast('Import Successful', `Merged and synced ${sanitized.length} records to MongoDB (Total now: ${merged.length}).`, 'success');
        } else {
          setRecords(previousRecords);
          addToast('Database Sync Error', 'Changes were reverted because MongoDB sync failed.', 'error');
        }
      });
    }
  }, [records, selectedId, addToast]);

  return {
    records,
    isLoading,
    loadError,
    refreshRecords,
    filteredRecords,
    paginatedRecords,
    selectedId,
    setSelectedId,
    selectedRecord,
    searchQuery,
    setSearchQuery,
    debouncedQuery,
    countyFilter,
    setCountyFilter: handleSetCountyFilter,
    cityFilter,
    setCityFilter,
    availableCities,
    terrainFilter,
    setTerrainFilter,
    hasCityPermitOnly,
    setHasCityPermitOnly,
    hasCountyPermitOnly,
    setHasCountyPermitOnly,
    sortOption,
    setSortOption,
    pageSize,
    setPageSize,
    currentPage: safeCurrentPage,
    setCurrentPage,
    totalPages,
    uniqueCounties,
    allCities,
    stats,
    createRecord,
    updateRecord,
    applyApprovedRecord,
    bulkUpdateLinks,
    deleteRecord,
    resetFilters,
    exportData,
    importRecords
  };
}
