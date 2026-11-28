import { MortgageRecord } from '../types/mortgage';

/**
 * Exports the full Mortgagee Directory dataset as a downloadable CSV file
 */
export function exportMortgageesCsv(records: MortgageRecord[], filename = 'FL_InsureBase_Mortgagee_Directory.csv') {
  if (!records || records.length === 0) return;

  const headers = [
    'Lender Name',
    'ISAOA / ATIMA / Name2',
    'Address',
    'City',
    'State',
    'ZIP',
    'Telephone',
    'Telephone2',
    'FAX',
    'Email',
    'Online Portal',
    'Notes',
    'Last Updated'
  ];

  const escapeCsv = (val: string | null | undefined) => {
    if (!val) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const csvRows = [headers.join(',')];

  for (const r of records) {
    const row = [
      escapeCsv(r.Name),
      escapeCsv(r.Name2),
      escapeCsv(r.Address),
      escapeCsv(r.City),
      escapeCsv(r.State),
      escapeCsv(r.ZIP),
      escapeCsv(r.Telephone),
      escapeCsv(r.Telephone2),
      escapeCsv(r.FAX),
      escapeCsv(r.email),
      escapeCsv(r.Online),
      escapeCsv(r.Notes),
      escapeCsv(r.LastUpdated)
    ];
    csvRows.push(row.join(','));
  }

  const csvContent = csvRows.join('\r\n');
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
