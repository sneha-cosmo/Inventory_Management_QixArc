import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ts from 'typescript';
import DataBackupPage from '../src/pages/DataBackup';
import * as panel from '../src/components/StockReconciliationPanel';
import { INITIAL_INVENTORY, INITIAL_WAREHOUSES } from '../src/constants';
import { BACKUP_FORMAT, type BackupSnapshot } from '../src/persistence/snapshot';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import { immutableCopy } from '../src/stock/model';
import { LOCALES } from '../src/locales';
import type { Staff, StaffRole } from '../src/types';
import { StockReconciliationPreview } from '../src/components/StockReconciliationPreview';

function fixture(): BackupSnapshot {
  return { format: BACKUP_FORMAT, schemaVersion: 1, appVersion: 'test', createdAt: '2026-01-01T00:00:00Z', revision: 7, localStorage: {}, data: {
    inventory: [{ ...INITIAL_INVENTORY[0], id: 'item', currentStock: 5 }], warehouses: [{ ...INITIAL_WAREHOUSES[0], id: 'w1' }],
    stockLevels: [{ itemId: 'item', warehouseId: 'w1', quantity: 5 }], batches: [], transfers: [], adjustments: [],
    orders: [], categories: [], suppliers: [], customers: [], invoices: [], payments: [], purchaseOrders: [], salesOrders: [], staff: [], auditLogs: [], ewayBills: [], syncStatuses: [],
    adaptiveSettings: {}, notificationSettings: DEFAULT_NOTIFICATION_SETTINGS, taxSettings: DEFAULT_TAX_SETTINGS, ewbSettings: DEFAULT_EWAY_BILL_SETTINGS, userNotificationStates: {}
  } };
}
function pageProps(role: StaffRole = 'admin') {
  const snapshot = immutableCopy(fixture());
  const currentUser: Staff = { id: 'staff-a', name: 'Review Admin', role, email: 'test@example.invalid' };
  return { currentUser, language: 'en' as const, storageAvailable: true, storageKind: 'indexeddb' as const,
    lastSavedAt: null, lastSavedBytes: 0, revision: 7, hasPreviousSnapshot: false,
    getCurrentSnapshot: vi.fn(() => snapshot), onDownloadBackup: vi.fn(() => null),
    onMergeBackup: vi.fn(async () => { throw new Error('Merge must not run during review'); }),
    onUndoMerge: vi.fn(async () => ({ ok: false as const, reason: 'no_previous' as const })),
    onClearSavedData: vi.fn(async () => ({ ok: false as const, reason: 'denied' as const })), onNavigateHome: vi.fn() };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('DataBackup reconciliation composition (server rendering, not browser acceptance)', () => {
  it('mounts for admin in not_run state, without invoking any backup mutations', () => {
    const props = pageProps();
    const spy = vi.spyOn(panel, 'StockReconciliationPanel');
    const html = renderToStaticMarkup(React.createElement(DataBackupPage, props));
    expect(html).toContain('Run read-only review');
    expect(html).toContain('data-review-state="not_run"');
    expect(html).not.toContain('data-review-state="current"');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(props.getCurrentSnapshot).toHaveBeenCalledTimes(1);
    for (const callback of [props.onDownloadBackup, props.onMergeBackup, props.onUndoMerge, props.onClearSavedData, props.onNavigateHome]) expect(callback).not.toHaveBeenCalled();
  });
  it.each(['inventory_manager', 'billing_clerk', 'viewer', 'staff_viewer'] as const)('preserves the admin gate for %s', role => {
    const props = pageProps(role);
    const spy = vi.spyOn(panel, 'StockReconciliationPanel');
    const html = renderToStaticMarkup(React.createElement(DataBackupPage, props));
    expect(html).toContain(LOCALES.en['backup.adminOnlyTitle']);
    expect(html).not.toContain('Run read-only review');
    expect(spy).not.toHaveBeenCalled();
    expect(props.onMergeBackup).not.toHaveBeenCalled();
  });
  it('passes exactly existing snapshot, language and resolved currentUser.id, never mutation callbacks', () => {
    const props = pageProps();
    const spy = vi.spyOn(panel, 'StockReconciliationPanel');
    renderToStaticMarkup(React.createElement(DataBackupPage, props));
    const received = spy.mock.calls[0][0];
    expect(Object.keys(received).sort()).toEqual(['language', 'snapshot', 'userId']);
    expect(received.userId).toBe('staff-a');
    expect(received.snapshot).toBe(props.getCurrentSnapshot.mock.results[0].value);
    expect(received.language).toBe('en');
  });
  it('keys the stateful child by existing user identity, not role, display name or object reference', () => {
    const props = pageProps();
    const snapshot = props.getCurrentSnapshot();
    const first = panel.StockReconciliationPanel({ snapshot, language: 'en', userId: props.currentUser.id });
    const sameUser = panel.StockReconciliationPanel({ snapshot: structuredClone(snapshot), language: 'ta', userId: props.currentUser.id });
    const differentUser = panel.StockReconciliationPanel({ snapshot, language: 'en', userId: 'staff-b' });
    expect(first.key).toBe('staff-a');
    expect(sameUser.key).toBe(first.key);
    expect(differentUser.key).toBe('staff-b');
    expect(differentUser.type).toBe(first.type);
    expect(Object.keys(first.props).sort()).toEqual(['language', 'snapshot']);
  });
  it('uses the new resolved user ID and removes the panel when permission is lost', () => {
    const props = pageProps();
    const spy = vi.spyOn(panel, 'StockReconciliationPanel');
    renderToStaticMarkup(React.createElement(DataBackupPage, props));
    renderToStaticMarkup(React.createElement(DataBackupPage, { ...props, currentUser: { ...props.currentUser, id: 'staff-b' } }));
    expect(spy.mock.calls.map(call => call[0].userId)).toEqual(['staff-a', 'staff-b']);
    const denied = renderToStaticMarkup(React.createElement(DataBackupPage, { ...props, currentUser: { ...props.currentUser, role: 'viewer' } }));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(denied).not.toContain('data-review-state');
  });
  it('new renders start not_run and the existing route condition owns page unmounting', () => {
    const props = pageProps();
    for (let i = 0; i < 2; i++) {
      const html = renderToStaticMarkup(React.createElement(DataBackupPage, props));
      expect(html).toContain('data-review-state="not_run"');
    }
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    expect(app).toMatch(/activeTab === 'data_backup' && \(\s*<DataBackupPage/);
    // This verifies the lifecycle wiring, not client-side click/focus behavior.
  });
  it('retains existing backup controls and restricts editors to temporary hypothetical inputs', () => {
    const html = renderToStaticMarkup(React.createElement(DataBackupPage, pageProps()));
    for (const key of ['backup.statusTitle', 'backup.downloadTitle', 'backup.undoTitle', 'backup.clearTitle'] as const) {
      const escapedLabel = renderToStaticMarkup(React.createElement(React.Fragment, null, LOCALES.en[key]));
      expect(html).toContain(escapedLabel);
    }
    const panelHtml = renderToStaticMarkup(React.createElement(panel.StockReconciliationPanel,
      { snapshot: fixture(), language: 'en', userId: 'staff-a' }));
    expect(panelHtml).toContain('data-review-inputs');
    expect(panelHtml).not.toMatch(/<(textarea|form)\b/);
    const buttons = [...panelHtml.matchAll(/<button\b[^>]*>([^<]*)<\/button>/g)].map(match => match[1]);
    expect(buttons).toEqual(['Run read-only review', 'Append item policy', 'Append hypothetical proposal']);
    expect(buttons.join(' ')).not.toMatch(/approve|apply|save|persist|migrate|activate|opening|correct stock|delete|remove|reorder/i);
    expect(panelHtml).toContain('Nothing is saved to inventory or backups.');
    expect(panelHtml).toContain('No quantity policy is supplied');
    expect(panelHtml).toContain('no proposals are generated');
  });
  it('retains all pre-existing DataBackup source bytes outside the two approved integration additions', () => {
    const source = readFileSync(new URL('../src/pages/DataBackup.tsx', import.meta.url), 'utf8');
    const original = source.replace("import { StockReconciliationPanel } from '../components/StockReconciliationPanel';\n", '')
      .replace('      <StockReconciliationPanel snapshot={currentSnapshot} language={language} userId={currentUser.id} />\n', '');
    expect(createHash('sha256').update(original).digest('hex')).toBe('115a574e2466e882b682dac168ac0abc4f85551f41782f29bd0b97a02e637f41');
  });
  it('wires review generation only inside the explicit button handler, with no polling/effect imports', () => {
    const source = readFileSync(new URL('../src/components/StockReconciliationPanel.tsx', import.meta.url), 'utf8');
    const ast = ts.createSourceFile('panel.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const calls: ts.CallExpression[] = [];
    const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(ast) === 'runReconciliationSession') calls.push(node); ts.forEachChild(node, visit); };
    visit(ast);
    expect(calls).toHaveLength(1);
    let parent: ts.Node | undefined = calls[0];
    while (parent && !ts.isJsxAttribute(parent)) parent = parent.parent;
    expect(parent && ts.isJsxAttribute(parent) ? parent.name.getText(ast) : null).toBe('onClick');
    expect(source).not.toMatch(/\b(useEffect|useLayoutEffect|setInterval|setTimeout)\s*\(/);
  });
  it.each(['en', 'ta'] as const)('renders integration labels in %s without changing frozen locales', language => {
    const props = pageProps();
    const html = renderToStaticMarkup(React.createElement(DataBackupPage, { ...props, language }));
    expect(html).toContain(language === 'en' ? 'Run read-only review' : 'மாற்றமில்லா ஆய்வை இயக்கவும்');
    expect(html).toContain(LOCALES[language]['stockReview.notRun']);
  });
  it('does not access storage from the new panel or mutate the supplied snapshot', () => {
    const snapshot = immutableCopy(fixture());
    const before = structuredClone(snapshot);
    const forbidden = new Proxy({}, { get() { throw new Error('No storage access'); } });
    vi.stubGlobal('indexedDB', forbidden); vi.stubGlobal('localStorage', forbidden);
    renderToStaticMarkup(React.createElement(panel.StockReconciliationPanel, { snapshot, language: 'en', userId: 'staff-a' }));
    const result = panel.runReconciliationSession(panel.createReconciliationSession('test-session'), snapshot);
    expect(panel.getReconciliationViewState(result, snapshot).kind).toBe('current');
    expect(snapshot).toEqual(before);
  });
});

type EditorNodeProps = {
  children?: React.ReactNode; value?: string; checked?: boolean; type?: string;
  onClick?: () => void; onChange?: (event: { currentTarget: { value: string; checked: boolean } }) => void;
};
// Traverse the stateless editor's returned elements to exercise its actual draft
// callbacks. This is NOT a mounted React update test or browser acceptance.
function editorNodes(draft: panel.ReconciliationDraft, onChange: (draft: panel.ReconciliationDraft) => void) {
  const nodes: React.ReactElement<EditorNodeProps>[] = [];
  function visit(node: React.ReactNode) {
    React.Children.forEach(node, child => {
      if (React.isValidElement<EditorNodeProps>(child)) { nodes.push(child); visit(child.props.children); }
    });
  }
  visit(panel.ReconciliationDraftEditor({ draft, language: 'en', onChange }));
  return nodes;
}
function filledDraft(): panel.ReconciliationDraft {
  return { policyEnabled: true, ledgerId: 'explicit-ledger', version: '7',
    items: [{ id: 'item', unit: fixture().data.inventory[0].unit, kind: 'measurable', decimalPlaces: '2' }],
    proposals: [
      { target: 'warehouse', itemId: 'item', warehouseId: { text: 'w1', isNull: false }, batchId: { text: 'retained batch text', isNull: true }, proposedQuantity: '6', reason: 'FIRST proposal' },
      { target: 'item', itemId: 'item', warehouseId: { text: 'retained warehouse text', isNull: true }, batchId: { text: '', isNull: true }, proposedQuantity: '7', reason: 'SECOND proposal' }
    ] };
}

describe('temporary review editor presentation and callback wiring', () => {
  it('starts with blank policy fields, disabled policy mode and no proposal rows', () => {
    const draft = panel.createReconciliationSession('session').draft;
    const html = renderToStaticMarkup(React.createElement(panel.ReconciliationDraftEditor, { draft, language: 'en', onChange: vi.fn() }));
    expect(html).toContain('<fieldset disabled=""');
    expect(html).not.toContain('data-proposal-index');
    expect(html).not.toContain('data-policy-index');
    expect(html).not.toContain('checked=""');
    expect((html.match(/value=""/g) ?? [])).toHaveLength(2);
  });
  it('appends a completely blank proposal without changing, dropping or sorting existing rows', () => {
    const draft = immutableCopy(filledDraft()); const onChange = vi.fn();
    const append = editorNodes(draft, onChange).find(node => node.type === 'button' && node.props.children === 'Append hypothetical proposal')!;
    append.props.onClick!();
    const next = onChange.mock.calls[0][0] as panel.ReconciliationDraft;
    expect(next.proposals).toHaveLength(3);
    expect(next.proposals.slice(0, 2)).toEqual(draft.proposals);
    expect(next.proposals[2]).toEqual({ target: '', itemId: '', warehouseId: { text: '', isNull: false }, batchId: { text: '', isNull: false }, proposedQuantity: '', reason: '' });
    expect(draft.proposals).toHaveLength(2);
  });
  it('edits only the selected array index, retaining duplicate targets and every other value', () => {
    const draft = immutableCopy(filledDraft()); const onChange = vi.fn();
    const field = editorNodes(draft, onChange).find(node => node.type === 'input' && node.props.value === 'SECOND proposal')!;
    field.props.onChange!({ currentTarget: { value: 'changed second reason', checked: false } });
    const next = onChange.mock.calls[0][0] as panel.ReconciliationDraft;
    expect(next.proposals).toEqual([draft.proposals[0], { ...draft.proposals[1], reason: 'changed second reason' }]);
    const target = editorNodes(next, onChange).find(node => node.type === 'select' && node.props.value === 'item')!;
    target.props.onChange!({ currentTarget: { value: 'warehouse', checked: false } });
    const changed = onChange.mock.calls[1][0] as panel.ReconciliationDraft;
    expect(changed.proposals).toEqual([draft.proposals[0], { ...next.proposals[1], target: 'warehouse' }]);
    expect(changed.proposals[1].warehouseId).toEqual(draft.proposals[1].warehouseId);
  });
  it('keeps identifier text when explicitly toggling nullable input', () => {
    const draft = filledDraft(); const onChange = vi.fn();
    const checkboxes = editorNodes(draft, onChange).filter(node => node.type === 'input' && node.props.type === 'checkbox');
    // policy, first warehouse, first batch, second warehouse, second batch
    checkboxes[2].props.onChange!({ currentTarget: { value: '', checked: false } });
    const next = onChange.mock.calls[0][0] as panel.ReconciliationDraft;
    expect(next.proposals[0].batchId).toEqual({ text: 'retained batch text', isNull: false });
    expect(next.proposals[1]).toEqual(draft.proposals[1]);
  });
  it('appends a blank item policy and never guesses kind, precision, unit or identity', () => {
    const draft = filledDraft(); const onChange = vi.fn();
    editorNodes(draft, onChange).find(node => node.type === 'button' && node.props.children === 'Append item policy')!.props.onClick!();
    expect(onChange.mock.calls[0][0].items).toEqual([...draft.items, { id: '', unit: '', kind: '', decimalPlaces: '' }]);
  });
  it('edits policy controls without filling or changing any other policy fields', () => {
    const draft = filledDraft(); const onChange = vi.fn();
    const nodes = editorNodes(draft, onChange);
    nodes.find(node => node.type === 'input' && node.props.value === '7')!.props.onChange!({ currentTarget: { value: '', checked: false } });
    expect(onChange.mock.calls[0][0]).toEqual({ ...draft, version: '' });
    nodes.find(node => node.type === 'select' && node.props.value === 'measurable')!.props.onChange!({ currentTarget: { value: 'indivisible', checked: false } });
    expect(onChange.mock.calls[1][0].items[0]).toEqual({ ...draft.items[0], kind: 'indivisible' });
    // Existing precision 2 is deliberately retained for the engine to reject.
  });
  it.each(['en', 'ta'] as const)('renders every malformed draft row and text value in %s', language => {
    const draft = filledDraft();
    const malformed = { ...draft, proposals: [{ ...draft.proposals[0], proposedQuantity: '' }, { ...draft.proposals[1], proposedQuantity: 'not a number <keep>' }] };
    const html = renderToStaticMarkup(React.createElement(panel.ReconciliationDraftEditor, { draft: malformed, language, onChange: vi.fn() }));
    expect(html).toContain('data-proposal-index="0"'); expect(html).toContain('data-proposal-index="1"');
    expect(html.indexOf('FIRST proposal')).toBeLessThan(html.indexOf('SECOND proposal'));
    expect(html).toContain('value="not a number &lt;keep&gt;"');
    expect(html).toContain('value=""');
    expect(html).not.toMatch(/type="number"|type="submit"|<form\b/);
  });
  it('renders assessed proposals at their original array indices with unchanged engine explanations', () => {
    const draft = filledDraft();
    const session = panel.runReconciliationSession(panel.editReconciliationDraft(panel.createReconciliationSession('session'), draft), fixture());
    const review = session.lastSuccessfulReview!;
    expect(review.corePreview.proposedCorrections.map(p => [p.reason, p.delta])).toEqual([['FIRST proposal', 1], ['SECOND proposal', 2]]);
    const html = renderToStaticMarkup(React.createElement(StockReconciliationPreview, { language: 'en', state: { kind: 'current', review } }));
    const rows = [...html.matchAll(/<li\b[^>]*data-review-proposal="true"[^>]*>([\s\S]*?)<\/li>/g)].map(match => match[1]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('FIRST proposal'); expect(rows[0]).not.toContain('SECOND proposal');
    expect(rows[1]).toContain('SECOND proposal');
    expect(rows[0]).toContain('>6</dd>'); expect(rows[1]).toContain('>7</dd>');
    for (const issue of review.corePreview.issues) {
      expect(html).toContain(renderToStaticMarkup(React.createElement(React.Fragment, null, issue.explanation)));
    }
    expect(html).toContain(LOCALES.en['stockReview.proposalOnly']);
  });
  it('keeps all requests visible and unassessed when the engine blocks duplicate targets', () => {
    const draft = filledDraft();
    const duplicates = { ...draft, proposals: [draft.proposals[0], { ...draft.proposals[0], reason: 'DUPLICATE retained' }] };
    const session = panel.runReconciliationSession(panel.editReconciliationDraft(panel.createReconciliationSession('session'), duplicates), fixture());
    const review = session.lastSuccessfulReview!;
    const html = renderToStaticMarkup(React.createElement(StockReconciliationPreview, { language: 'en', state: { kind: 'current', review } }));
    expect(review.corePreview.proposedCorrections).toEqual([]);
    expect(html).toContain('FIRST proposal'); expect(html).toContain('DUPLICATE retained');
    const rows = [...html.matchAll(/<li\b[^>]*data-review-proposal="true"[^>]*>([\s\S]*?)<\/li>/g)].map(match => match[1]);
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toContain(LOCALES.en['stockReview.notAssessed']);
  });
  it('has only append controls, no persistence, approval, migration, application or reorder controls', () => {
    const draft = filledDraft(); const onChange = vi.fn();
    const nodes = editorNodes(draft, onChange);
    expect(nodes.filter(node => node.type === 'button').map(node => node.props.children))
      .toEqual(['Append item policy', 'Append hypothetical proposal']);
    expect(onChange).not.toHaveBeenCalled();
    const source = readFileSync(new URL('../src/components/StockReconciliationPanel.tsx', import.meta.url), 'utf8');
    const ast = ts.createSourceFile('panel.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const calls: string[] = [];
    const visit = (node: ts.Node) => { if (ts.isCallExpression(node)) calls.push(node.expression.getText(ast)); ts.forEachChild(node, visit); };
    visit(ast);
    expect(calls.some(call => /localStorage|indexedDB|fetch|\.sort$|\.filter$|\.splice$|\.reverse$|Movement|Checkpoint|applyCorrection|approve/i.test(call))).toBe(false);
    const valueImports = ast.statements.filter(ts.isImportDeclaration).filter(node => !node.importClause?.isTypeOnly).map(node => node.moduleSpecifier.getText(ast));
    expect(valueImports.some(value => /persistence|useInventoryStore|rules\/stock/.test(value))).toBe(false);
  });
});
