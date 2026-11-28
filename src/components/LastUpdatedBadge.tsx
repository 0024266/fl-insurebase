import React from 'react';
import { formatMetadataDate, resolveUpdatedByName } from '../utils/formatters';

interface LastUpdatedBadgeProps {
  timestamp?: string | null;
  updatedBy?: string | null;
  fallbackDate?: string;
  fallbackBy?: string;
  className?: string;
}

export const LastUpdatedBadge = React.memo(function LastUpdatedBadge({
  timestamp,
  updatedBy,
  fallbackDate = '2025-01-01',
  fallbackBy = 'FL InsureBase',
  className = ''
}: LastUpdatedBadgeProps) {
  const formattedDate = formatMetadataDate(timestamp, fallbackDate);
  const displayName = resolveUpdatedByName(updatedBy, fallbackBy);

  return (
    <span
      className={`inline-flex items-center text-[10.5px] leading-tight text-slate-400 bg-slate-50/75 border border-slate-200/70 rounded px-1.5 py-0.5 tabular-nums select-none ${className}`}
      title={`Last updated on ${formattedDate} by ${displayName}`}
    >
      Last updated on {formattedDate} by {displayName}
    </span>
  );
});
