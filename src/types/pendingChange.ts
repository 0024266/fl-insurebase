export type MissingMortgageField =
  | 'phone'
  | 'fax'
  | 'portal'
  | 'email'
  | 'clause'
  | 'address';

export type PendingEntityType = 'mortgage' | 'permit' | 'carrier';
export type PendingChangeAction = 'update' | 'create';
export type PendingChangeStatus = 'pending' | 'approved' | 'rejected';

export interface FieldDiffItem {
  field: string;
  label: string;
  currentValue: string;
  proposedValue: string;
  isMissingContribution: boolean;
}

export interface PendingChangeRequest {
  id: string;
  entityType: PendingEntityType;
  action: PendingChangeAction;
  recordId: string;
  entityName: string;
  targetField?: string;
  currentRecord: Record<string, any> | null;
  proposedChanges: Record<string, any>;
  diffs: FieldDiffItem[];
  submitterName?: string;
  sourceReference?: string;
  status: PendingChangeStatus;
  submittedAt: string;
  reviewedAt?: string;
  reviewNote?: string;
}
