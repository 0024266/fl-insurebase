import { MortgageRecord } from '../types/mortgage';
import { FloridaZipRecord } from '../types/permits';
import { CarrierRecord } from '../types/carrier';
import { FieldDiffItem, MissingMortgageField } from '../types/pendingChange';

const PLACEHOLDER_VALUES = new Set([
  '',
  '-',
  '--',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'tbd',
  'unknown',
  'no phone',
  'no phone on file',
  'no fax',
  'no fax on file',
  'no portal',
  'no online portal',
  'no email',
  'no direct email on file',
  'no address on file',
  'no mailing address on file'
]);

/**
 * Returns true if a string value is empty, null, undefined, or a known placeholder string.
 */
export function isMissingValue(value: string | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  const trimmed = String(value).trim().toLowerCase();
  return PLACEHOLDER_VALUES.has(trimmed);
}

export interface MortgageMissingSummary {
  missingPhone: boolean;
  missingFax: boolean;
  missingPortal: boolean;
  missingEmail: boolean;
  missingClause: boolean;
  missingAddress: boolean;
  missingFields: MissingMortgageField[];
  hasAnyMissing: boolean;
}

/**
 * Inspects a MortgageRecord and identifies all missing or placeholder fields.
 */
export function inspectMissingMortgageData(record: MortgageRecord | null | undefined): MortgageMissingSummary {
  if (!record) {
    return {
      missingPhone: true,
      missingFax: true,
      missingPortal: true,
      missingEmail: true,
      missingClause: true,
      missingAddress: true,
      missingFields: ['phone', 'fax', 'portal', 'email', 'clause', 'address'],
      hasAnyMissing: true
    };
  }

  const missingPhone = isMissingValue(record.Telephone) && isMissingValue(record.Telephone2);
  const missingFax = isMissingValue(record.FAX);
  const missingPortal = isMissingValue(record.Online);
  const missingEmail = isMissingValue(record.email);
  const missingClause = isMissingValue(record.Name2);
  const missingAddress =
    isMissingValue(record.Address) ||
    isMissingValue(record.City) ||
    isMissingValue(record.State) ||
    isMissingValue(record.ZIP);

  const missingFields: MissingMortgageField[] = [];
  if (missingPhone) missingFields.push('phone');
  if (missingFax) missingFields.push('fax');
  if (missingPortal) missingFields.push('portal');
  if (missingEmail) missingFields.push('email');
  if (missingClause) missingFields.push('clause');
  if (missingAddress) missingFields.push('address');

  return {
    missingPhone,
    missingFax,
    missingPortal,
    missingEmail,
    missingClause,
    missingAddress,
    missingFields,
    hasAnyMissing: missingFields.length > 0
  };
}

export interface PermitMissingSummary {
  missingPaLink: boolean;
  missingCityPermit: boolean;
  missingCountyPermit: boolean;
  missingFields: string[];
  hasAnyMissing: boolean;
}

export function inspectMissingPermitData(record: FloridaZipRecord | null | undefined): PermitMissingSummary {
  if (!record) {
    return {
      missingPaLink: true,
      missingCityPermit: true,
      missingCountyPermit: true,
      missingFields: ['pa_link', 'city_permit', 'county_permit'],
      hasAnyMissing: true
    };
  }
  const missingPaLink = isMissingValue(record.PAlink);
  const missingCityPermit = isMissingValue(record.PermitByCity);
  const missingCountyPermit = isMissingValue(record.PermitByCounty);

  const missingFields: string[] = [];
  if (missingPaLink) missingFields.push('pa_link');
  if (missingCityPermit) missingFields.push('city_permit');
  if (missingCountyPermit) missingFields.push('county_permit');

  return {
    missingPaLink,
    missingCityPermit,
    missingCountyPermit,
    missingFields,
    hasAnyMissing: missingFields.length > 0
  };
}

export interface CarrierMissingSummary {
  missingAgentPortal: boolean;
  missingCsPhone: boolean;
  missingCsEmail: boolean;
  missingPayments: boolean;
  missingFields: string[];
  hasAnyMissing: boolean;
}

export function inspectMissingCarrierData(record: CarrierRecord | null | undefined): CarrierMissingSummary {
  if (!record) {
    return {
      missingAgentPortal: true,
      missingCsPhone: true,
      missingCsEmail: true,
      missingPayments: true,
      missingFields: ['agent_portal', 'cs_phone', 'cs_email', 'payments'],
      hasAnyMissing: true
    };
  }
  const missingAgentPortal = isMissingValue(record.AgentPortalLogin);
  const missingCsPhone = isMissingValue(record.CustomerServicePhone);
  const missingCsEmail = isMissingValue(record.CustomerServiceEmail);
  const missingPayments = isMissingValue(record.Payments);

  const missingFields: string[] = [];
  if (missingAgentPortal) missingFields.push('agent_portal');
  if (missingCsPhone) missingFields.push('cs_phone');
  if (missingCsEmail) missingFields.push('cs_email');
  if (missingPayments) missingFields.push('payments');

  return {
    missingAgentPortal,
    missingCsPhone,
    missingCsEmail,
    missingPayments,
    missingFields,
    hasAnyMissing: missingFields.length > 0
  };
}

/**
 * Normalizes a US phone or fax number into a clean standard format when 10 or 11 digits are entered.
 */
export function normalizePhoneOrFax(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const extMatch = trimmed.match(/(?:ext\.?|x)\s*(\d+)$/i);
  const extPart = extMatch ? ` ext. ${extMatch[1]}` : '';
  const basePart = extMatch ? trimmed.slice(0, extMatch.index) : trimmed;
  const digits = basePart.replace(/\D/g, '');

  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}${extPart}`;
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}${extPart}`;
  }
  return trimmed.replace(/\s+/g, ' ');
}

/**
 * Normalizes a portal URL so it is trimmed and prefixed with https:// when a valid domain is entered.
 */
export function normalizePortalUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.includes('.') && !trimmed.includes(' ')) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export const MORTGAGE_FIELD_LABELS: Record<string, string> = {
  Name: 'Lender / Entity Name',
  Name2: 'ISAOA / ATIMA / Loss Payee Clause',
  Address: 'Mailing Street Address / PO Box',
  City: 'City',
  State: 'State',
  ZIP: 'ZIP Code',
  Telephone: 'Primary Phone',
  Telephone2: 'Secondary Phone',
  FAX: 'FAX Number',
  Online: 'Online Portal URL',
  email: 'Servicing / Escrow Email',
  Notes: 'Operational Notes'
};

export const PERMIT_FIELD_LABELS: Record<string, string> = {
  City: 'City / Municipality',
  County: 'County',
  zip: 'ZIP Code',
  PAlink: 'Property Appraiser URL',
  PermitByCity: 'Municipal Building Permit Portal URL',
  PermitByCounty: 'County Building Permit Portal URL',
  Terrain: 'Wind Terrain Exposure (B / C)'
};

export const CARRIER_FIELD_LABELS: Record<string, string> = {
  Carrier: 'Carrier Name',
  AgentPortalLogin: 'Agent Portal URL',
  Payments: 'Online Payments URL',
  CustomerServicePhone: 'Customer Service Phone',
  CustomerServiceEmail: 'Customer Service Email',
  ClaimsPhone: 'Claims Phone',
  ClaimsEmail: 'Claims Email',
  CC_Fee: 'Credit Card Fee Details',
  Notes: 'Operational Notes'
};

/**
 * Computes field-by-field diffs between an existing record (or null for new records)
 * and proposed field changes. Ignores unchanged or empty no-op fields.
 */
export function computeRecordDiffs(
  entityType: 'mortgage' | 'permit' | 'carrier',
  currentRecord: Record<string, any> | null,
  proposedChanges: Record<string, any>
): FieldDiffItem[] {
  const labels =
    entityType === 'mortgage'
      ? MORTGAGE_FIELD_LABELS
      : entityType === 'permit'
      ? PERMIT_FIELD_LABELS
      : CARRIER_FIELD_LABELS;
  const diffs: FieldDiffItem[] = [];

  for (const [field, label] of Object.entries(labels)) {
    if (!(field in proposedChanges)) continue;

    const rawCurrent = currentRecord ? currentRecord[field] : '';
    const rawProposed = proposedChanges[field];

    const cleanCurrent = isMissingValue(rawCurrent) ? '' : String(rawCurrent).trim();
    const cleanProposed = isMissingValue(rawProposed) ? '' : String(rawProposed).trim();

    // Skip if nothing changed
    if (cleanCurrent === cleanProposed) continue;
    // Skip if current was empty and proposed is also empty
    if (!cleanCurrent && !cleanProposed) continue;

    diffs.push({
      field,
      label,
      currentValue: cleanCurrent,
      proposedValue: cleanProposed,
      isMissingContribution: !cleanCurrent && Boolean(cleanProposed)
    });
  }

  return diffs;
}

/**
 * Maps a MissingMortgageField key to the corresponding MortgageRecord property name.
 */
export function mapMissingFieldToRecordKey(field?: MissingMortgageField): string {
  switch (field) {
    case 'phone':
      return 'Telephone';
    case 'fax':
      return 'FAX';
    case 'portal':
      return 'Online';
    case 'email':
      return 'email';
    case 'clause':
      return 'Name2';
    case 'address':
      return 'Address';
    default:
      return '';
  }
}

export function getPermitDisplayName(rec: FloridaZipRecord): string {
  return `${rec.City || 'Jurisdiction'}, FL ${String(rec.zip || '').padStart(5, '0')} (${rec.County || ''} County)`;
}
