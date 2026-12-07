import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createSeedData } from '../src/constants';
import ThreeWayMatching from '../src/components/ThreeWayMatching';
import { buildDefaultStockLevels, buildSnapshot, parseSnapshot, serializeSnapshot } from '../src/persistence/snapshot';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import { createAuditEvent } from '../src/rules/audit';
import { Clock } from '../src/rules/clock';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import {
  canReviewThreeWayMatch, canViewThreeWayMatch, comparePurchases, matchingReviews,
  matchMoney, parseMatchTolerance, recordMatchingReview
} from '../src/rules/threeWayMatching';
import type { AuditLog, InventoryItem, Invoice, InvoiceLine, PurchaseOrder, Staff, Supplier } from '../src/types';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';

const today = '2026-12-03';
const supplier: Supplier = { id: 'supplier', name: 'Fixture supplier', category: '', contact: '', email: '' };
const product: InventoryItem = { id: 'product', name: 'Fixture parts', sku: 'FX', uqc: 'NOS', unit: 'units', categoryId: 'cat',
  currentStock: 100, minStock: 5, dailyConsumption: 0, safetyStock: 0, leadTime: 3 };
const po: PurchaseOrder = { id: 'PO-1', supplierId: supplier.id, date: today, status: 'received', totalAmount: 100,
  items: [{ itemId: product.id, quantity: 10, receivedQuantity: 10, rate: 10 }] };
const receipt = (id: string): AuditLog => ({
  id, action: 'Goods Receipt', entityType: 'PurchaseOrder', entityId: po.id, timestamp: today + 'T10:00:00Z',
  details: 'Goods received for PO PO-1: 5 units of Fixture parts delivered to Central under Batch Lot #1. Status updated to partially_received.'
});
const bill = (patch: Partial<Invoice> = {}, line: Partial<InvoiceLine> = {}): Invoice => ({
  id: 'BILL-1', orderId: po.id, orderType: 'purchase', date: today, dueDate: today, status: 'unpaid',
  paidAmount: 0, totalAmount: 118, cgst: 9, sgst: 9, igst: 0,
  lines: [{ itemId: product.id, uqc: product.uqc, quantity: 10, unitPrice: 10, taxableAmount: 100, gstRate: 18,
    cgst: 9, sgst: 9, igst: 0, lineTotal: 118, ...line }], ...patch
});
const source = (order = po, invoices = [bill()], auditLogs: AuditLog[] = []) => ({
  orders: [order], invoices, suppliers: [supplier], inventory: [product], auditLogs, tolerance: 1n
});
const partialBill = () => bill({ totalAmount: 59, cgst: 4.5, sgst: 4.5 },
  { quantity: 5, taxableAmount: 50, cgst: 4.5, sgst: 4.5, lineTotal: 59 });
const user = (role: Staff['role']): Staff => ({ id: role, name: role, email: '', role, permissions: {}, lastActive: today });

describe('three-way comparison', () => {
  it('compares exact order, cumulative receipt and bill quantities and prices', () => {
    const [match] = comparePurchases(source());
    expect(match.status).toBe('Matched');
    expect(match.hasUnverifiedSupplier).toBe(true);
    expect(match.lines[0]).toMatchObject({ ordered: '10', received: '10', billed: '10', poUnitPrice: '₹10',
      poLineTotal: 10000n, billRecordedSubtotal: 10000n, billSubtotalDifference: 0n, findings: [] });
  });

  it('keeps open partial receipts and billing pending and does not sum receipt audits twice', () => {
    const partial = { ...po, status: 'partially_received' as const, items: [{ ...po.items[0], receivedQuantity: 5 }] };
    const [pending] = comparePurchases(source(partial, [partialBill()], [receipt('A')]));
    expect(pending.status).toBe('Pending receipt');
    expect(pending.lines[0].received).toBe('5');
    const [completed] = comparePurchases(source(po, [bill()], [receipt('A'), receipt('B')]));
    expect(completed.status).toBe('Matched');
    expect(completed.lines[0].received).toBe('10');
    expect(completed.receipts).toHaveLength(2);
  });

  it('reports excess receipts, excess bills, and under-billing for a closed PO', () => {
    const over = { ...po, items: [{ ...po.items[0], receivedQuantity: 11 }] };
    const [excessReceipt] = comparePurchases(source(over));
    expect(excessReceipt.status).toBe('Quantity mismatch');
    expect(excessReceipt.findings.some(finding => finding.message.includes('exceeds the order'))).toBe(true);
    const open = { ...po, status: 'partially_received' as const, items: [{ ...po.items[0], receivedQuantity: 5 }] };
    const [excessBill] = comparePurchases(source(open));
    expect(excessBill.status).toBe('Quantity mismatch');
    expect(excessBill.lines[0].billedDifference).toBe('5');
    const [shortBill] = comparePurchases(source(po, [partialBill()]));
    expect(shortBill.status).toBe('Quantity mismatch');
    expect(shortBill.lines[0].billedDifference).toBe('−5');
  });

  it('compares multiple bills without collapsing their unit prices', () => {
    const priced = bill({ id: 'BILL-2', totalAmount: 64.9, cgst: 4.95, sgst: 4.95 },
      { quantity: 5, unitPrice: 11, taxableAmount: 55, cgst: 4.95, sgst: 4.95, lineTotal: 64.9 });
    const [match] = comparePurchases(source(po, [partialBill(), priced]));
    expect(match.status).toBe('Price mismatch');
    expect(match.lines[0].billed).toBe('10');
    expect(match.lines[0].billPrices.map(price => [price.invoiceId, price.difference, price.percentage]))
      .toEqual([['BILL-1', 0n, '0%'], ['BILL-2', 100n, '10%']]);
    expect(match.lines[0].billSubtotalDifference).toBe(500n);
  });

  it('detects PO subtotal or bill line mismatches, and uses half-up paise tolerance', () => {
    const fractional = { ...po, totalAmount: 1, items: [{ ...po.items[0], quantity: 1, receivedQuantity: 1, rate: 1 }] };
    const invoice = bill({ cgst: 0, sgst: 0, totalAmount: 1.01 },
      { quantity: 1, unitPrice: 1.005, taxableAmount: 1.01, lineTotal: 1.01, gstRate: 0, cgst: 0, sgst: 0 });
    const input = source(fractional, [invoice]);
    expect(comparePurchases({ ...input, tolerance: 0n })[0].status).toBe('Price mismatch');
    const [withTolerance] = comparePurchases(input);
    expect(withTolerance.status).toBe('Matched');
    expect(withTolerance.lines[0].billSubtotalDifference).toBe(1n);
    expect(withTolerance.lines[0].billPrices[0].unitPrice).toBe('₹1.005');
    expect(parseMatchTolerance(' 2.05 ')).toBe(205n);
    expect(['-1', '', '1e9', '0.001'].map(parseMatchTolerance)).toEqual([undefined, undefined, undefined, undefined]);
    expect(matchMoney(-1n)).toBe('−₹0.01');
  });

  it('detects internal tax differences and flags unknown extras without identifying them as freight', () => {
    const [tax] = comparePurchases(source(po, [bill({ cgst: 8 })]));
    expect(tax.status).toBe('Tax mismatch');
    const [extra] = comparePurchases(source(po, [bill({ totalAmount: 125 })]));
    expect(extra.status).toBe('Requires review');
    expect(extra.documents[0].extraDifference).toBe(700n);
    expect(extra.findings[0].message).toContain('does not identify');
  });

  it('distinguishes missing bills, missing received evidence and missing invoice item details', () => {
    expect(comparePurchases(source(po, []))[0].status).toBe('Pending supplier bill');
    const pending = { ...po, status: 'pending' as const, items: [{ ...po.items[0], receivedQuantity: undefined }] };
    expect(comparePurchases(source(pending, []))[0].status).toBe('Pending receipt');
    expect(comparePurchases(source({ ...pending, status: 'received' }))[0].status).toBe('Requires review');
    const [lineMissing] = comparePurchases(source(po, [bill({ lines: undefined })]));
    expect(lineMissing.status).toBe('Requires review');
    expect(lineMissing.lines[0].billed).toBe('Unavailable');
    const unknownStatus = JSON.parse(JSON.stringify({ ...po, status: 'legacy' })) as PurchaseOrder;
    expect(comparePurchases(source(unknownStatus))[0].status).toBe('Requires review');
    expect(comparePurchases(source(po, [bill({ orderType: 'sales' }), bill({ status: 'void' })]))[0].status)
      .toBe('Pending supplier bill');
  });

  it('excludes duplicate bill IDs and wrong supplier associations and surfaces orphan bills', () => {
    const [duplicate] = comparePurchases(source(po, [bill(), bill()]));
    expect(duplicate.status).toBe('Requires review');
    expect(duplicate.lines[0].billed).toBe('Unavailable');
    const contradictory = { ...bill(), supplierId: 'other supplier' };
    const [mismatch] = comparePurchases(source(po, [contradictory]));
    expect(mismatch.status).toBe('Requires review');
    expect(mismatch.lines[0].billed).toBe('Unavailable');
    const [purchase, orphan] = comparePurchases(source(po, [bill({ orderId: 'unknown-po' })]));
    expect(purchase.status).toBe('Pending supplier bill');
    expect(orphan).toMatchObject({ status: 'Requires review', order: undefined });
  });

  it('does not mutate the purchase, receipt or supplier evidence used by matching', () => {
    const input = source(po, [bill()], [receipt('A')]);
    const before = JSON.stringify(input, (_, v) => typeof v === 'bigint' ? v.toString() : v);
    comparePurchases(input);
    expect(JSON.stringify(input, (_, v) => typeof v === 'bigint' ? v.toString() : v)).toBe(before);
  });
});

describe('permission gates, review and persistence', () => {
  it('limits review to authorized roles, requires reasons and leaves discrepancy statuses in place', () => {
    const [match] = comparePurchases(source(po, [partialBill()]));
    const audit = vi.fn();
    const admin = user('admin');
    const manager = user('inventory_manager');
    const viewer = { ...user('viewer'), permissions: { viewFinancials: false } };
    expect(canViewThreeWayMatch(viewer)).toBe(false);
    expect(canReviewThreeWayMatch(manager)).toBe(false);
    expect(recordMatchingReview(match, 'Reviewed', 'Follow up', manager, audit)).toBe(false);
    expect(recordMatchingReview(match, 'Resolved', '   ', admin, audit)).toBe(false);
    expect(recordMatchingReview(match, 'Reviewed', ' Follow up ', admin, audit)).toBe(true);
    expect(recordMatchingReview(match, 'Resolved', 'Supplier confirmed an adjustment is pending', admin, audit)).toBe(true);
    expect(audit).toHaveBeenCalledTimes(2);
    const logs = audit.mock.calls.map(([action, entityType, entityId, details]) => createAuditEvent({
      action, entityType, entityId, details, operatorName: admin.name, operatorId: admin.id
    })).reverse();
    const reviews = matchingReviews(logs, match.key);
    expect(reviews.map(review => review.outcome)).toEqual(['Resolved', 'Reviewed']);
    expect(reviews[1]).toMatchObject({ reason: 'Follow up', evidence: match.evidence });
    expect(comparePurchases(source(po, [partialBill()], logs))[0].status).toBe('Quantity mismatch');
    expect(comparePurchases({ ...source(po, [partialBill()], logs), tolerance: 2n })[0].evidence).not.toBe(match.evidence);
  });

  it('exports, validates and reloads a purchase invoice and review without touching stock or payment data', async () => {
    const seed = createSeedData();
    const reviewed = comparePurchases(source(po, [partialBill()]))[0];
    const auditLogs = [...seed.auditLogs];
    const admin = user('admin');
    recordMatchingReview(reviewed, 'Reviewed', 'Verify remainder', admin, (action, entityType, entityId, details) =>
      auditLogs.unshift(createAuditEvent({ action, entityType, entityId, details, operatorName: admin.name })));
    const businessFields = { inventory: seed.inventory, payments: seed.payments, stockLevels: buildDefaultStockLevels(seed.inventory) };
    const snapshot = buildSnapshot({ createdAt: Clock.getCurrentDate().toISOString(), revision: 1, data: {
      ...seed, ...businessFields,
      inventory: [...seed.inventory, product], suppliers: [...seed.suppliers, supplier], purchaseOrders: [...seed.purchaseOrders, po],
      invoices: [...seed.invoices, partialBill()], auditLogs, adaptiveSettings: {}, notificationSettings: DEFAULT_NOTIFICATION_SETTINGS,
      taxSettings: DEFAULT_TAX_SETTINGS, ewbSettings: DEFAULT_EWAY_BILL_SETTINGS, userNotificationStates: {}
    } });
    const validated = parseSnapshot(serializeSnapshot(snapshot));
    expect(validated.valid).toBe(true);
    if (!validated.valid) return;
    const storage = new MemorySnapshotStorage();
    await storage.save(validated.snapshot);
    const reloaded = await storage.load('current');
    expect(reloaded?.data.invoices.at(-1)).toEqual(partialBill());
    expect(reloaded?.data.inventory.slice(0, -1)).toEqual(seed.inventory);
    expect(reloaded?.data.payments).toEqual(seed.payments);
    expect(reloaded?.data.stockLevels).toEqual(businessFields.stockLevels);
    expect(matchingReviews(reloaded?.data.auditLogs ?? [], reviewed.key)[0]?.reason).toBe('Verify remainder');
  });

  it('renders an authorized responsive register and no matching data for a restricted role', () => {
    const props = { ...source(), onBack: vi.fn(), onOpenPurchase: vi.fn(), onAudit: vi.fn() };
    const view = renderToStaticMarkup(createElement(ThreeWayMatching, { ...props, user: user('admin') }));
    expect(view).toContain('Three-Way Matching');
    expect(view).toContain('Fixture supplier');
    expect(view).toContain('sm:grid-cols-3');
    expect(view).toContain('Inspect match');
    const restricted = renderToStaticMarkup(createElement(ThreeWayMatching, { ...props, user: {
      ...user('viewer'), permissions: { viewFinancials: false }
    } }));
    expect(restricted).not.toContain('Fixture supplier');
    expect(props.onAudit).not.toHaveBeenCalled();
  });
});
