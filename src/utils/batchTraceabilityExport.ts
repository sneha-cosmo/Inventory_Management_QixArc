import { evidenceLabels, type BatchTraceReport, type TraceRow } from '../rules/batchTraceability';
import { loadPdfLibs } from './documentPdf';

export const traceReportTitle = 'Traceability & Recall Report';
export const traceScopeNote = 'Stock is from the current snapshot. Dates filter event evidence, not historical balances. Undated events are excluded when dates are set.';
export const traceCoverageNote = 'Unresolved leads are excluded from batch-attributed sales and customer lists. Unknown quantities are unavailable from the recorded evidence.';
export const traceTableHead = ['Evidence group', 'Reference', 'Event date', 'Quantity', 'Classification', 'Evidence'];

export function traceReportContext(report: BatchTraceReport) {
  const f = report.filters;
  return [
    { label: 'Current stock snapshot captured', value: report.capturedAt },
    { label: 'Snapshot revision', value: String(report.revision) },
    { label: 'Event date range', value: (f.from || 'Any start') + ' to ' + (f.to || 'Any end') + ' · ' + report.timeZone },
    { label: 'Candidate filters', value: 'Search: ' + (f.query || 'All') + ' · Warehouse: ' + (f.warehouse || 'All') +
      ' · Expiry: ' + (f.expiry || 'All') + ' · Recall: ' + (f.recall || 'All') },
    { label: 'Date scope', value: traceScopeNote },
    { label: 'Coverage limitation', value: traceCoverageNote }
  ];
}

export function traceRowCells(row: TraceRow) {
  return [row.group, row.reference, row.date ?? 'Unavailable', row.quantity === null ? 'Unknown' : String(row.quantity),
    evidenceLabels[row.evidence], row.explanation];
}

export function traceExportSections(report: BatchTraceReport) {
  return {
    overview: [...traceReportContext(report), ...report.summary].map(({ label, value }) => [label, value]),
    evidence: report.rows.map(traceRowCells)
  };
}

export function safeCsvCell(value: string) {
  // Prefix untrusted spreadsheet formulas, including those hidden after whitespace or control characters.
  const safe = /^[\t\r\n]|^[\s\u0000-\u001f]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function traceReportCsv(report: BatchTraceReport) {
  const sections = traceExportSections(report);
  return [[traceReportTitle], ['Metric or scope', 'Recorded value'], ...sections.overview, [], traceTableHead, ...sections.evidence]
    .map(cells => cells.map(safeCsvCell).join(',')).join('\r\n') + '\r\n';
}

export async function traceReportPdf(report: BatchTraceReport) {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const sections = traceExportSections(report);
  doc.setProperties({ title: traceReportTitle });
  doc.setFontSize(17);
  doc.text(traceReportTitle, 14, 15);
  autoTable(doc, { startY: 21, head: [['Metric or scope', 'Recorded value']], body: sections.overview,
    styles: { fontSize: 9, overflow: 'linebreak' }, headStyles: { fillColor: [30, 43, 94] } });
  doc.addPage();
  autoTable(doc, { head: [traceTableHead], body: sections.evidence, styles: { fontSize: 8, overflow: 'linebreak' },
    headStyles: { fillColor: [30, 43, 94] }, rowPageBreak: 'avoid',
    columnStyles: { 0: { cellWidth: 30 }, 1: { cellWidth: 37 }, 2: { cellWidth: 24 }, 3: { cellWidth: 20 }, 4: { cellWidth: 34 } } });
  return doc.output('blob');
}
