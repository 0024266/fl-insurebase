import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  X,
  CheckCircle2,
  XCircle,
  Clock,
  Search,
  Building2,
  MapPin,
  RefreshCw,
  ArrowRight,
  ShieldAlert,
  Sparkles,
  Check,
  AlertCircle,
  Filter
} from 'lucide-react';
import {
  PendingChangeRequest,
  PendingEntityType,
  PendingChangeStatus
} from '../types/pendingChange';
import {
  fetchPendingChanges,
  approvePendingChange,
  rejectPendingChange
} from '../utils/api';

interface AdminApprovalQueueModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRecordApproved: (
    entityType: PendingEntityType,
    updatedRecord: any,
    request: PendingChangeRequest
  ) => void;
  onPendingCountChange?: (count: number) => void;
  onToast: (title: string, desc?: string, type?: 'success' | 'info' | 'error') => void;
}

export function AdminApprovalQueueModal({
  isOpen,
  onClose,
  onRecordApproved,
  onPendingCountChange,
  onToast
}: AdminApprovalQueueModalProps) {
  const [items, setItems] = useState<PendingChangeRequest[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters: default to 'pending' and 'all' entity types
  const [statusFilter, setStatusFilter] = useState<PendingChangeStatus>('pending');
  const [entityFilter, setEntityFilter] = useState<PendingEntityType | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Per-request selected fields & review notes
  const [selectedFieldsByReq, setSelectedFieldsByReq] = useState<Record<string, string[]>>({});
  const [reviewNotesByReq, setReviewNotesByReq] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const allItems = await fetchPendingChanges({ throwOnError: true });
      setItems(allItems);

      // Initialize selected fields for all pending requests
      const initSelected: Record<string, string[]> = {};
      let pendingCount = 0;
      for (const req of allItems) {
        if (req.status === 'pending') pendingCount++;
        initSelected[req.id] = (req.diffs || []).map((d) => d.field);
      }
      setSelectedFieldsByReq((prev) => ({ ...initSelected, ...prev }));
      if (onPendingCountChange) {
        onPendingCountChange(pendingCount);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error && err.message ? err.message : 'Failed to load review queue from database.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    if (isOpen) {
      loadQueue();
    }
  }, [isOpen, loadQueue]);

  const countsByStatus = useMemo(() => {
    const counts = { pending: 0, approved: 0, rejected: 0 };
    for (const item of items) {
      if (entityFilter !== 'all' && item.entityType !== entityFilter) continue;
      if (item.status in counts) {
        counts[item.status]++;
      }
    }
    return counts;
  }, [items, entityFilter]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (item.status !== statusFilter) return false;
      if (entityFilter !== 'all' && item.entityType !== entityFilter) return false;
      if (!q) return true;

      const haystack = [
        item.entityName,
        item.recordId,
        item.submitterName,
        item.sourceReference,
        item.targetField,
        ...(item.diffs || []).map(
          (d) => `${d.field} ${d.label} ${d.currentValue || ''} ${d.proposedValue || ''}`
        )
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [items, statusFilter, entityFilter, searchQuery]);

  if (!isOpen) return null;

  const toggleFieldSelection = (reqId: string, fieldKey: string, allDiffFields: string[]) => {
    setSelectedFieldsByReq((prev) => {
      const current = prev[reqId] ?? allDiffFields;
      const exists = current.includes(fieldKey);
      const next = exists ? current.filter((f) => f !== fieldKey) : [...current, fieldKey];
      return { ...prev, [reqId]: next };
    });
  };

  const handleApprove = async (item: PendingChangeRequest) => {
    const allFields = (item.diffs || []).map((d) => d.field);
    const approvedFields = selectedFieldsByReq[item.id] ?? allFields;
    if (approvedFields.length === 0) {
      onToast(
        'Select At Least One Field',
        'Check at least one proposed field change to approve and apply.',
        'error'
      );
      return;
    }

    setProcessingId(item.id);
    try {
      const reviewNote = (reviewNotesByReq[item.id] || '').trim() || undefined;
      const res = await approvePendingChange(item.id, {
        approvedFields,
        reviewNote
      });

      if (!res.ok || !res.request) {
        onToast(
          'Approval Failed',
          res.error || 'Could not apply changes to live MongoDB record.',
          'error'
        );
        return;
      }

      setItems((prev) => {
        const next = prev.map((r) => (r.id === item.id ? res.request! : r));
        if (onPendingCountChange) {
          onPendingCountChange(next.filter((r) => r.status === 'pending').length);
        }
        return next;
      });

      if (res.updatedRecord) {
        onRecordApproved(item.entityType, res.updatedRecord, res.request);
      }

      onToast(
        'Approved & Applied',
        `Updated live ${
          item.entityType === 'mortgage'
            ? 'mortgagee'
            : item.entityType === 'carrier'
            ? 'carrier'
            : 'permit'
        } record for ${item.entityName}.`,
        'success'
      );
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (item: PendingChangeRequest) => {
    setProcessingId(item.id);
    try {
      const reviewNote = (reviewNotesByReq[item.id] || '').trim() || undefined;
      const res = await rejectPendingChange(item.id, reviewNote);
      if (!res.ok || !res.request) {
        onToast('Rejection Failed', res.error || 'Could not reject request.', 'error');
        return;
      }

      setItems((prev) => {
        const next = prev.map((r) => (r.id === item.id ? res.request! : r));
        if (onPendingCountChange) {
          onPendingCountChange(next.filter((r) => r.status === 'pending').length);
        }
        return next;
      });

      onToast(
        'Change Request Rejected',
        `Marked submission for ${item.entityName} as rejected without modifying live records.`,
        'info'
      );
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto font-sans">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-[calc(100vw-1.5rem)] sm:max-w-5xl shadow-2xl overflow-hidden my-auto flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold tracking-tight truncate">
                  Admin Approval Queue — Mortgages & Permits
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold">
                  {countsByStatus.pending} Pending
                </span>
              </div>
              <p className="text-[11px] text-slate-300 truncate">
                Review proposed field updates before approving and publishing to live directory records
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadQueue}
              disabled={isLoading}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors"
              title="Refresh review queue"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter & Search Toolbar */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {/* Status Pills */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 ${
                statusFilter === 'pending'
                  ? 'bg-amber-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/90'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Pending ({countsByStatus.pending})</span>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('approved')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 ${
                statusFilter === 'approved'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/90'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Approved ({countsByStatus.approved})</span>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('rejected')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all flex items-center gap-1.5 ${
                statusFilter === 'rejected'
                  ? 'bg-rose-600 text-white shadow-2xs'
                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/90'
              }`}
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Rejected ({countsByStatus.rejected})</span>
            </button>
          </div>

          {/* Entity Type Filter Pills */}
          <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setEntityFilter('all')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                entityFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Types
            </button>
            <button
              type="button"
              onClick={() => setEntityFilter('mortgage')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-all flex items-center gap-1 ${
                entityFilter === 'mortgage'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3 h-3 text-sky-700" />
              <span>Mortgages</span>
            </button>
            <button
              type="button"
              onClick={() => setEntityFilter('permit')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer transition-all flex items-center gap-1 ${
                entityFilter === 'permit'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapPin className="w-3 h-3 text-emerald-700" />
              <span>Permits</span>
            </button>
          </div>

          {/* Search Input */}
          <div className="relative flex-1 min-w-[210px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search lender, city, ID, or field..."
              className="w-full h-8.5 pl-8 pr-7 rounded-lg bg-white border border-slate-200/90 text-xs text-slate-800 focus:outline-hidden focus:border-sky-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Queue Content List */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4 bg-slate-100/60">
          {loadError && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-3 font-medium">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={loadQueue}
                className="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold shrink-0 cursor-pointer transition-colors"
              >
                Retry
              </button>
            </div>
          )}

          {isLoading && items.length === 0 ? (
            <div className="py-16 text-center text-slate-500">
              <RefreshCw className="w-7 h-7 text-sky-600 animate-spin mx-auto mb-2.5" />
              <p className="text-sm font-semibold text-slate-700">
                Loading Pending Change Queue...
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="bg-white border border-slate-200/90 rounded-xl p-12 text-center">
              <Filter className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
              <h4 className="text-sm font-bold text-slate-800">
                No {statusFilter} change requests found
              </h4>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                {statusFilter === 'pending'
                  ? 'All submitted lender and permit updates have been reviewed. New user submissions will appear here automatically.'
                  : `No ${statusFilter} submissions match your current filter criteria.`}
              </p>
            </div>
          ) : (
            filteredItems.map((item) => {
              const allDiffFields = (item.diffs || []).map((d) => d.field);
              const selectedFields = selectedFieldsByReq[item.id] ?? allDiffFields;
              const isProcessing = processingId === item.id;

              return (
                <div
                  key={item.id}
                  className="bg-white border border-slate-200/90 rounded-xl shadow-2xs overflow-hidden"
                >
                  {/* Item Header Bar */}
                  <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      {/* Entity Type Badge */}
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold uppercase border ${
                          item.entityType === 'mortgage'
                            ? 'bg-sky-50 text-sky-800 border-sky-200'
                            : item.entityType === 'carrier'
                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {item.entityType === 'mortgage' ? (
                          <Building2 className="w-3 h-3" />
                        ) : item.entityType === 'carrier' ? (
                          <Building2 className="w-3 h-3" />
                        ) : (
                          <MapPin className="w-3 h-3" />
                        )}
                        <span>
                          {item.entityType === 'mortgage'
                            ? 'Mortgagee'
                            : item.entityType === 'carrier'
                            ? 'Carrier'
                            : 'FL Permit'}
                        </span>
                      </span>

                      {/* Action Badge */}
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold uppercase border ${
                          item.action === 'create'
                            ? 'bg-purple-50 text-purple-800 border-purple-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {item.action === 'create' ? '+ New Record' : 'Record Update'}
                      </span>

                      {/* Entity Name */}
                      <h4 className="text-sm font-bold text-slate-900 truncate">
                        {item.entityName}
                      </h4>

                      {/* Target Record Identifier */}
                      <span className="text-[11px] font-mono text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded">
                        {item.action === 'create'
                          ? 'New Record'
                          : `ID: ${item.recordId || 'Unknown'}`}
                      </span>
                    </div>

                    {/* Timestamp & Submitter Metadata */}
                    <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>Submitted: {item.submittedAt}</span>
                      </span>
                      <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded text-[11px] font-medium">
                        By: {item.submitterName?.trim() || 'Contributor'}
                      </span>
                      {item.sourceReference && (
                        <span className="bg-sky-50 text-sky-800 border border-sky-200/70 px-2 py-0.5 rounded text-[11px] font-medium">
                          Source: {item.sourceReference}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Field-by-Field Diff Table: Current Value vs Proposed Value */}
                  <div className="p-4">
                    <div className="overflow-x-auto border border-slate-200/80 rounded-xl">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200/80 text-slate-600 text-[11px] uppercase tracking-wider font-bold">
                            {item.status === 'pending' && (
                              <th className="py-2 px-3 w-10 text-center">Apply</th>
                            )}
                            <th className="py-2 px-3 w-[24%]">Field</th>
                            <th className="py-2 px-3 w-[36%]">Current Live Value</th>
                            <th className="py-2 px-3 w-[40%]">Proposed Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70">
                          {(item.diffs || []).map((diff) => {
                            const isChecked = selectedFields.includes(diff.field);
                            return (
                              <tr
                                key={diff.field}
                                className={
                                  diff.isMissingContribution
                                    ? 'bg-emerald-50/35 hover:bg-emerald-50/60'
                                    : 'hover:bg-slate-50/80'
                                }
                              >
                                {item.status === 'pending' && (
                                  <td className="py-2.5 px-3 text-center align-middle">
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() =>
                                        toggleFieldSelection(item.id, diff.field, allDiffFields)
                                      }
                                      className="w-3.5 h-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500 cursor-pointer"
                                    />
                                  </td>
                                )}
                                <td className="py-2.5 px-3 font-bold text-slate-800 align-middle">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span>{diff.label}</span>
                                    {diff.isMissingContribution && (
                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                        <Sparkles className="w-2.5 h-2.5" />
                                        <span>Missing Info Added</span>
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 font-mono text-slate-500 align-middle break-all">
                                  {diff.currentValue ? (
                                    <span className="line-through text-slate-400">
                                      {diff.currentValue}
                                    </span>
                                  ) : (
                                    <span className="italic text-slate-400 font-sans text-[11px]">
                                      Empty / Missing on file
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 font-mono font-bold text-emerald-800 align-middle break-all">
                                  <div className="flex items-center gap-1.5">
                                    <ArrowRight className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span>{diff.proposedValue}</span>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Action Bar for Pending Items OR Audit Summary for Approved/Rejected Items */}
                    {item.status === 'pending' ? (
                      <div className="mt-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                        <input
                          type="text"
                          value={reviewNotesByReq[item.id] || ''}
                          onChange={(e) =>
                            setReviewNotesByReq((prev) => ({
                              ...prev,
                              [item.id]: e.target.value
                            }))
                          }
                          placeholder="Optional admin review note or rejection reason..."
                          className="flex-1 h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-800 focus:outline-hidden focus:border-sky-600"
                        />

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleReject(item)}
                            disabled={isProcessing}
                            className="px-3.5 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer disabled:opacity-50 transition-colors flex items-center gap-1.5"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleApprove(item)}
                            disabled={isProcessing || selectedFields.length === 0}
                            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-bold cursor-pointer disabled:cursor-not-allowed shadow-xs transition-colors flex items-center gap-1.5"
                          >
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                            <span>
                              {isProcessing
                                ? 'Applying...'
                                : `Approve & Apply (${selectedFields.length})`}
                            </span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-lg border border-slate-200/70">
                        <div className="flex items-center gap-2">
                          {item.status === 'approved' ? (
                            <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Approved & Applied to Live Directory</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-bold text-rose-700">
                              <AlertCircle className="w-3.5 h-3.5" />
                              <span>Rejected</span>
                            </span>
                          )}
                          {item.reviewedAt && (
                            <span className="text-slate-400">• {item.reviewedAt}</span>
                          )}
                        </div>
                        {item.reviewNote && (
                          <span className="italic text-slate-600">
                            Note: &ldquo;{item.reviewNote}&rdquo;
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
