import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StockReconciliationPreview, type StockReconciliationViewState } from '../src/components/StockReconciliationPreview';
import { LOCALES, type Language } from '../src/locales';
import { createStockManifest, type ProposedStockCorrection, type ReconciliationSource } from '../src/stock/model';
import { createReconciliationReview, isReconciliationReviewStale } from '../src/stock/reconciliationReview';

function fixture() {
  const source: ReconciliationSource = { workspaceId: 'test-view', revision: 7,
    items: [{ id: 'fabric', unit: 'kg', currentStock: 500 }], warehouses: [{ id: 'w1' }, { id: 'w2' }],
    stockLevels: [{ itemId: 'fabric', warehouseId: 'w1', quantity: 300 }, { itemId: 'fabric', warehouseId: 'w2', quantity: 200 }],
    batches: [350, 150].map((quantity, i) => ({ id: `b${i}`, itemId: 'fabric', warehouseId: `w${i + 1}`, batchNumber: `B${i}`,
      quantity, manufactureDate: '2026-01-01', expiryDate: '2027-01-01' })) };
  const policy = createStockManifest('test-view-policy', [{ id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 6 } }]);
  const evidence = { transfers: [{ id: 't1', itemId: 'fabric', sourceWarehouseId: 'w1', destWarehouseId: 'w2', quantity: 100, date: '2026-02-01', status: 'transit' }],
    adjustments: [{ id: 'a1', itemId: 'fabric', warehouseId: 'w1', quantity: -15, date: '2026-02-01', type: 'damage', disposition: 'Quarantined' }] };
  const proposals: ProposedStockCorrection[] = [350, 150].map((proposedQuantity, i) => ({ target: 'warehouse', itemId: 'fabric', warehouseId: `w${i + 1}`, batchId: null,
    proposedQuantity, reason: `Candidate ${i + 1}, not a verified count` }));
  return { source, policy, evidence, proposals };
}
function render(state: StockReconciliationViewState, language: Language = 'en') {
  return renderToStaticMarkup(React.createElement(StockReconciliationPreview, { state, language }));
}
function section(html: string, name: string) {
  const start = html.indexOf(`data-review-section="${name}"`);
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf('</section>', start));
}
function escape(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}
afterEach(() => vi.unstubAllGlobals());

describe('standalone stock reconciliation presentation', () => {
  it('renders the untouched core comparisons and all four original record collections', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence);
    const html = render({ kind: 'current', review });
    const table = section(html, 'comparisons');
    expect((table.match(/data-review-comparison=/g) ?? []).length).toBe(3);
    for (const quantity of [500, 300, 350, 200, 150]) expect(table).toContain(`>${quantity}</td>`);
    expect(table).toContain('&quot;kg&quot;');
    expect(table).toContain(LOCALES.en['stockReview.allWarehouses']);
    for (const [name, count] of [['items', 1], ['warehouses', 2], ['balances', 2], ['batches', 2]] as const) {
      expect((section(html, name).match(/data-review-record=/g) ?? []).length).toBe(count);
    }
    expect(html).toContain('test-view');
    expect(html).toContain(LOCALES.en['stockReview.previewOnly']);
    expect(html).toContain(LOCALES.en['stockReview.notReady']);
  });
  it.each(['en', 'ta'] as const)('preserves every original explanation verbatim in %s', language => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, [f.proposals[0]]);
    const before = structuredClone(review);
    const html = render({ kind: 'current', review }, language);
    for (const issue of [...review.corePreview.issues, ...review.corePreview.proposalIssues, ...review.issues, ...review.unresolvedWorkspaceIssues]) {
      expect(html).toContain(escape(issue.explanation));
      expect(html).toContain(escape(issue.code));
    }
    expect(review).toEqual(before);
    expect(html).toContain(LOCALES[language]['stockReview.originalExplanation']);
    expect(html).toContain(LOCALES[language]['stockReview.issue.warehouse_batch_coverage']);
    // Unmapped codes retain both the code and original explanation via a generic label.
    expect(html).toContain('allocation_evidence_unverified');
    expect(html).toContain(LOCALES[language]['stockReview.finding']);
  });
  it('keeps current, stale, not-run and invalid-input states visibly and semantically distinct', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence);
    expect(isReconciliationReviewStale(review, f.source, f.policy, f.evidence)).toBe(false);
    expect(isReconciliationReviewStale(review, { ...f.source, revision: 8 }, f.policy, f.evidence)).toBe(true);
    const current = render({ kind: 'current', review });
    const stale = render({ kind: 'stale', review });
    const invalid = render({ kind: 'invalid_input', message: 'Source validation failed' });
    const empty = render({ kind: 'not_run' });
    expect(current).toContain('role="status"');
    expect(current).toContain(LOCALES.en['stockReview.current']);
    expect(stale).toContain('role="alert"');
    expect(stale).toContain(LOCALES.en['stockReview.staleWarning']);
    expect(invalid).toContain('role="alert"');
    expect(invalid).toContain(LOCALES.en['stockReview.invalidInput']);
    expect(invalid).not.toContain(LOCALES.en['stockReview.current']);
    expect(invalid).not.toContain('data-review-comparison');
    expect(empty).toContain(LOCALES.en['stockReview.notRun']);
    expect(empty).not.toContain('data-review-comparison');
    expect(section(stale, 'core-findings')).toBe(section(current, 'core-findings'));
  });
  it('distinguishes rejected inputs from stale valid data without rendering an invalid review', () => {
    const f = fixture();
    let message = '';
    try { createReconciliationReview({ ...f.source, revision: -1 }, f.policy, f.evidence); }
    catch (error) { message = (error as Error).message; }
    expect(message).not.toBe('');
    const html = render({ kind: 'invalid_input', message });
    expect(html).toContain(escape(message));
    expect(html).not.toContain(LOCALES.en['stockReview.stale']);
  });
  it('shows only unknown derived quantities when policy is absent while retaining raw recorded values', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, null, f.evidence, f.proposals);
    const html = render({ kind: 'current', review });
    const table = section(html, 'comparisons');
    expect((table.match(/Unknown \/ requires verification/g) ?? []).length).toBe(12);
    expect(table).not.toContain('>0</td>');
    expect(section(html, 'items')).toContain('&quot;currentStock&quot;: 500');
    expect(html).toContain(LOCALES.en['stockReview.missingPolicy']);
    expect(section(html, 'proposals')).toContain(LOCALES.en['stockReview.blocked']);
    expect((section(html, 'proposals').match(/data-review-proposal=/g) ?? []).length).toBe(2);
  });
  it('distinguishes empty batch coverage from unknown warehouse and unbatched quantities', () => {
    const f = fixture();
    const review = createReconciliationReview({ ...f.source, stockLevels: [], batches: [] }, f.policy, { transfers: null, adjustments: null });
    const html = render({ kind: 'current', review });
    const table = section(html, 'comparisons');
    expect((table.match(/>0<\/td>/g) ?? []).length).toBe(1);
    expect((table.match(/Unknown \/ requires verification/g) ?? []).length).toBe(2);
    expect(html).toContain(LOCALES.en['stockReview.quantityLimit']);
    expect(html).toContain(LOCALES.en['stockReview.noRecords']);
  });
  it('labels consistent hypothetical results as proposals without hiding original discrepancies', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
    const html = render({ kind: 'current', review });
    const proposals = section(html, 'proposals');
    expect(proposals).toContain(LOCALES.en['stockReview.proposalOnly']);
    expect(proposals).toContain(LOCALES.en['stockReview.consistent_with_assessed_records']);
    expect(proposals).toContain('>300</dd>');
    expect(proposals).toContain('>350</dd>');
    expect(proposals).toContain('>50</dd>');
    expect(proposals).toContain('>-50</dd>');
    expect((proposals.match(/Not applied/g) ?? []).length).toBe(2);
    expect(section(html, 'hypothetical-comparisons')).toContain(LOCALES.en['stockReview.hypotheticalComparisons']);
    expect((section(html, 'core-findings').match(/data-review-finding=/g) ?? []).length).toBe(2);
  });
  it('retains every duplicate or rejected proposal with unknown unassessed before/delta values', () => {
    const f = fixture();
    const candidates = [f.proposals[0], f.proposals[0], { ...f.proposals[1], proposedQuantity: NaN }];
    const review = createReconciliationReview(f.source, f.policy, f.evidence, candidates);
    const html = section(render({ kind: 'current', review }), 'proposals');
    expect((html.match(/data-review-proposal=/g) ?? []).length).toBe(3);
    expect((html.match(/Unknown \/ requires verification/g) ?? []).length).toBe(6);
    expect(html).toContain('Invalid recorded quantity: NaN');
    expect(html).toContain(LOCALES.en['stockReview.blocked']);
  });
  it('renders six-place quantities exactly and keeps units separate without aggregation', () => {
    const f = fixture();
    const source: ReconciliationSource = { ...f.source, items: [
      { id: 'fabric', unit: 'kg', currentStock: 1.234567 }, { id: 'piece', unit: 'pcs', currentStock: 9007199254740991 }
    ], stockLevels: [
      { itemId: 'fabric', warehouseId: 'w1', quantity: 1.234567 }, { itemId: 'piece', warehouseId: 'w1', quantity: 9007199254740991 }
    ], batches: [] };
    const policy = createStockManifest('mixed', [...f.policy.items, { id: 'piece', unit: 'pcs', quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } }]);
    const html = section(render({ kind: 'current', review: createReconciliationReview(source, policy, { transfers: null, adjustments: null }) }), 'comparisons');
    expect(html).toContain('>1.234567</td>');
    expect(html).not.toContain('>1.235</td>');
    expect(html).toContain('>9007199254740991</td>');
    expect(html).toContain('&quot;kg&quot;');
    expect(html).toContain('&quot;pcs&quot;');
  });
  it('does not select a unit from ambiguous item identities', () => {
    const f = fixture();
    const review = createReconciliationReview({ ...f.source, items: [...f.source.items, { ...f.source.items[0], unit: 'meters' }] }, f.policy, f.evidence);
    const table = section(render({ kind: 'current', review }), 'comparisons');
    expect(table).not.toContain('&quot;kg&quot;');
    expect(table).not.toContain('&quot;meters&quot;');
    expect(table).toContain(LOCALES.en['stockReview.unknown']);
  });
  it.each(['', ' ', '\t', ' fabric', 'fabric '])('makes invalid ID %j visible without trimming or hiding its workspace finding', itemId => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, { transfers: [{ ...f.evidence.transfers[0], itemId }], adjustments: [] });
    const html = render({ kind: 'current', review });
    expect(section(html, 'workspace-findings')).toContain(escape(JSON.stringify(itemId)));
    expect(html).toContain(escape(`"itemId": ${JSON.stringify(itemId)}`));
    expect(html).toContain(LOCALES.en['stockReview.sourceIndex']);
  });
  it('preserves all safely malformed evidence and special values without lossy JSON serialization', () => {
    const f = fixture();
    const records = [null, undefined, NaN, Infinity, -Infinity, -0, true, 'text', ['x'],
      { id: 'raw', nested: { absent: undefined, nan: NaN, positive: Infinity, negative: -Infinity } }];
    const review = createReconciliationReview(f.source, f.policy, { transfers: records, adjustments: [] });
    const html = render({ kind: 'current', review });
    expect((html.match(/data-review-evidence=/g) ?? []).length).toBe(10);
    for (const text of ['undefined', 'NaN', 'Infinity', '-Infinity', '-0', 'true', '&quot;absent&quot;: undefined', '&quot;nan&quot;: NaN']) expect(html).toContain(text);
    expect(html).toContain('Unknown / requires verification (undefined)');
  });
  it('shows transit and quarantine quantities as unverified and does not add overlapping restrictions', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, { ...f.evidence,
      adjustments: [{ ...f.evidence.adjustments[0], recalled: true, expired: true }] });
    const html = render({ kind: 'current', review });
    expect(html).toContain('Document recorded quantity: 100');
    expect(html).toContain('Document recorded quantity: -15');
    expect((html.match(/Verified current position quantity: Unknown \/ requires verification/g) ?? []).length).toBe(2);
    expect(section(html, 'comparisons')).toContain('>500</td>');
    expect(html).toContain(LOCALES.en['stockReview.evidenceLimit']);
  });
  it('renders every record and finding beyond common display caps, including duplicate IDs and long text', () => {
    const f = fixture();
    const long = 'complete-evidence-'.repeat(500);
    const rows = Array.from({ length: 220 }, (_, i) => ({ ...f.evidence.transfers[0], id: 'duplicate', marker: `evidence-row-${i}-end`, notes: i === 219 ? long : '' }));
    const review = createReconciliationReview(f.source, f.policy, { transfers: rows, adjustments: [] });
    const html = render({ kind: 'stale', review });
    expect((html.match(/data-review-evidence=/g) ?? []).length).toBe(220);
    const expectedFindings = review.corePreview.issues.length + review.issues.length + review.unresolvedWorkspaceIssues.length +
      review.corePreview.unresolvedWorkspaceIssues.length + review.corePreview.proposalIssues.length + review.evidence.reduce((n, row) => n + row.issues.length, 0);
    expect((html.match(/data-review-finding=/g) ?? []).length).toBe(expectedFindings);
    for (let i = 0; i < 220; i++) expect(html).toContain(`evidence-row-${i}-end`);
    expect(html).toContain(long);
  });
  it('escapes HTML-like identities, raw evidence, reasons, explanations and error messages', () => {
    const f = fixture();
    const attack = '<img src=x onerror="attack()"><script>attack()</script>';
    const source = { ...f.source, items: [{ ...f.source.items[0], id: attack }],
      batches: f.source.batches.map(b => ({ ...b, id: attack })) };
    const proposal = { ...f.proposals[0], itemId: attack, reason: attack };
    const review = createReconciliationReview(source, f.policy, { transfers: [{ ...f.evidence.transfers[0], notes: attack }], adjustments: [] }, [proposal]);
    for (const html of [render({ kind: 'current', review }), render({ kind: 'invalid_input', message: attack })]) {
      expect(html).not.toContain('<script>');
      expect(html).not.toContain('<img ');
      expect(html).toContain('&lt;');
    }
    const html = render({ kind: 'current', review });
    expect(section(html, 'proposals')).toContain(escape(attack));
    for (const finding of review.corePreview.issues) expect(html).toContain(escape(finding.explanation));
  });
  it.each(['en', 'ta'] as const)('renders translated presentation labels and all coverage entries in %s', language => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
    const html = render({ kind: 'stale', review }, language);
    expect(html).toContain(`lang="${language}"`);
    for (const key of ['title', 'stale', 'proposalOnly', 'unknown', 'originalExplanation', 'coverage'] as const) {
      expect(html).toContain(escape(LOCALES[language][`stockReview.${key}`]));
    }
    for (const key of [...review.corePreview.coverage.assessed, ...review.corePreview.coverage.notAssessed]) expect(html).toContain(key);
  });
  it('keeps English/Tamil reconciliation keys complete and nonempty', () => {
    const keys = (language: Language) => Object.keys(LOCALES[language]).filter(k => k.startsWith('stockReview.')).sort();
    expect(keys('en')).toEqual(keys('ta'));
    expect(keys('en').length).toBeGreaterThan(0);
    for (const language of ['en', 'ta'] as const) for (const [key, value] of Object.entries(LOCALES[language])) {
      if (key.startsWith('stockReview.')) expect(value.trim()).not.toBe('');
    }
  });
  it('renders deterministically without mutating frozen reviews, accessing storage or exposing write controls', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
    const before = structuredClone(review);
    const forbidden = new Proxy({}, { get() { throw new Error('No storage or browser access allowed'); } });
    vi.stubGlobal('indexedDB', forbidden); vi.stubGlobal('localStorage', forbidden); vi.stubGlobal('window', forbidden);
    const html = render({ kind: 'current', review });
    expect(render({ kind: 'current', review })).toBe(html);
    expect(review).toEqual(before);
    expect(Object.isFrozen(review.evidence[0].raw)).toBe(true);
    expect(html).not.toMatch(/<(button|input|form|textarea|select)\b/);
    expect(html).not.toContain('onclick=');
    expect(html).toContain('<details');
    expect(html).toContain('<summary');
  });
});
