import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import StockTakePanel from '../src/components/StockTakePanel';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import type { BackupSnapshot, PersistedStoreData } from '../src/persistence/snapshot';
import type { ApprovalRequest } from '../src/rules/approvalWorkflow';
import { createApprovalEngine, type ApprovalPolicy } from '../src/services/approvalEngine';
import type { InventoryItem } from '../src/types';
import {
  appendStockCount, captureStockTakeScope, parseStockTakePayload, planStockTakePosting,
  STOCK_TAKE_KIND, stockTakeApprovalValue, stockTakeVariance, type StockTakePayload, type StockTakeRecord
} from '../src/rules/stockTake';
import { approvalFixture, maker, post as fixturePost, reviewer, seedApproval, viewer } from './approvalEngineFixtures';

const now = new Date('2026-12-12T10:00:00.000Z');
const item: InventoryItem = { id: 'count-item', name: 'Count item', sku: 'COUNT1', categoryId: 'fixture',
  unit: 'pcs', uqc: 'PCS', currentStock: 10, minStock: 0, dailyConsumption: 0, leadTime: 0, safetyStock: 0 };
const first = 'warehouse-1';
const other = 'warehouse-2';

function snapshotFixture(): BackupSnapshot {
  const base = approvalFixture();
  return { ...base, createdAt: now.toISOString(), data: {
    ...base.data,
    inventory: [{ ...item }], warehouses: [{ id: first, name: 'Main', location: 'Fixture' },
      { id: other, name: 'Overflow', location: 'Fixture' }],
    stockLevels: [{ itemId: item.id, warehouseId: first, quantity: 7 }, { itemId: item.id, warehouseId: other, quantity: 3 }],
    batches: [{ id: 'lot-1', itemId: item.id, warehouseId: first, batchNumber: 'A', quantity: 5,
      manufactureDate: '2026-01-01', expiryDate: '2029-12-31' },
    { id: 'lot-2', itemId: item.id, warehouseId: first, batchNumber: 'B', quantity: 2,
      manufactureDate: '2026-01-01', expiryDate: '2029-12-31' }],
    adjustments: [], auditLogs: [], orders: [], purchaseOrders: [], salesOrders: [], transfers: []
  } };
}

function scope(snapshot = snapshotFixture(), second = false): StockTakePayload {
  return { version: 1, scopes: [captureStockTakeScope(snapshot, item.id, first, false),
    ...(second ? [captureStockTakeScope(snapshot, item.id, other, true)] : [])] };
}

function add(draft: StockTakePayload, ...values: number[]) {
  return values.reduce((current, quantity, index) =>
    appendStockCount(current, index < 2 ? 0 : 1, index % 2, quantity, item), draft);
}

function makeRequest(draft: StockTakePayload): ApprovalRequest {
  return { id: 'stock-count', kind: STOCK_TAKE_KIND, ownerId: maker, approverId: reviewer, status: 'approved',
    revision: 3, approvedRevision: 3, submittedRevision: 2, payload: stockTakeApprovalValue(draft) };
}

function plan(snapshot: BackupSnapshot, draft: StockTakePayload, existing: StockTakeRecord[] = []) {
  return planStockTakePosting({ snapshot, request: makeRequest(draft), actorId: maker, operationId: 'approved-post' }, existing, now);
}

describe('stock take rules', () => {
  it('keeps raw audit details out of new baselines and still detects changed audit evidence', () => {
    const snapshot = snapshotFixture();
    snapshot.data.auditLogs.push({ id: 'audit-1', entityId: item.id, entityType: 'InventoryItem',
      action: 'Adjustment', details: 'private-audit-evidence', timestamp: snapshot.createdAt });
    const draft = add(scope(snapshot), 5, 2);
    expect(draft.scopes[0].baseline).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(JSON.stringify(stockTakeApprovalValue(draft))).not.toContain('private-audit-evidence');
    expect(() => plan(snapshot, draft)).not.toThrow();
    snapshot.data.auditLogs[0].details = 'different-evidence';
    expect(() => plan(snapshot, draft)).toThrow(/changed after count capture/);
  });

  it('captures complete lots and requires explicit unbatched confirmation', () => {
    const snapshot = snapshotFixture();
    expect(scope(snapshot).scopes[0].lines.map(row => [row.batchId, row.expected])).toEqual([['lot-1', 5], ['lot-2', 2]]);
    expect(() => captureStockTakeScope(snapshot, item.id, other, false)).toThrow(/intentionally unbatched/);
    const unbatched = scope(snapshot, true).scopes[1];
    expect(unbatched).toMatchObject({ unbatchedConfirmed: true, lines: [{ expected: 3, counts: [] }] });
    expect(unbatched.lines[0]).not.toHaveProperty('batchId');
  });

  it('distinguishes uncounted from zero and retains initial and recount observations', () => {
    const snapshot = snapshotFixture();
    const captured = scope(snapshot);
    expect(stockTakeVariance(captured.scopes[0].lines[0], item)).toBeNull();
    const original = add(captured, 0, 2);
    expect(stockTakeVariance(original.scopes[0].lines[0], item)).toBe(-5);
    const recounted = appendStockCount(original, 0, 0, 3, item);
    expect(recounted.scopes[0].lines[0].counts).toEqual([0, 3]);
    expect(original.scopes[0].lines[0].counts).toEqual([0]);
    expect(plan(snapshot, recounted).changes.stockTakes[0].lines[0]).toMatchObject({ counted: 3, variance: -2, counts: [0, 3] });
    expect(() => plan(snapshot, add(captured, 0))).toThrow(/uncounted/);
  });

  it('applies approved variances across warehouse, items and batches without mutating inputs', () => {
    const snapshot = snapshotFixture();
    const result = plan(snapshot, add(scope(snapshot, true), 4, 3, 0));
    expect(result.changes.batches?.map(row => row.quantity)).toEqual([4, 3]);
    expect(result.changes.stockLevels?.map(row => row.quantity)).toEqual([7, 0]);
    expect(result.changes.inventory?.[0].currentStock).toBe(7);
    expect(result.changes.adjustments?.map(row => row.quantity)).toEqual([-1, 1, -3]);
    expect(result.changes.stockTakes[0].lines.map(row => row.adjustmentId)).toEqual(result.effectIds.slice(1));
    expect(snapshot.data.batches.map(row => row.quantity)).toEqual([5, 2]);
    expect(snapshot.data.inventory[0].currentStock).toBe(10);
    expect(() => plan(snapshot, add(scope(snapshot, true), 4, 3, 0), result.changes.stockTakes)).toThrow(/already/);
  });

  it('posts a completion record for zero variance without writing stock', () => {
    const snapshot = snapshotFixture();
    const result = plan(snapshot, add(scope(snapshot), 5, 2));
    expect(Object.keys(result.changes)).toEqual(['stockTakes']);
    expect(result.changes.stockTakes[0].lines.every(row => row.variance === 0 && !('adjustmentId' in row))).toBe(true);
    expect(result.effectIds).toEqual(['ST:approved-post']);
  });

  it('rejects inconsistent warehouse totals, unknown positions and incomplete lot coverage', () => {
    const snapshot = snapshotFixture();
    snapshot.data.inventory[0].currentStock = 9;
    expect(() => scope(snapshot)).toThrow(/warehouse balances disagree/);
    snapshot.data.inventory[0].currentStock = 10;
    snapshot.data.batches[0].quantity = 4;
    expect(() => scope(snapshot)).toThrow(/Batch and warehouse quantities disagree/);
    expect(() => captureStockTakeScope(snapshot, item.id, 'unknown', true)).toThrow(/warehouse unknown/);
  });

  it('requires reconciliation for an in-transit transfer touching the count location', () => {
    const snapshot = snapshotFixture();
    snapshot.data.transfers.push({ id: 'in-transit', itemId: item.id, quantity: 1, sourceWarehouseId: first,
      destWarehouseId: other, date: '2026-12-12', status: 'transit', trackingNumber: 'fixture', carrier: 'Fixture' });
    expect(() => scope(snapshot)).toThrow(/in-transit transfer/);
  });

  it('blocks a baseline after another committed approval without counting draft or decision activity as stock movement', async () => {
    const snapshot = snapshotFixture();
    const draft = add(scope(snapshot), 5, 2);
    const storage = new MemorySnapshotStorage();
    const engine = await seedApproval(storage);
    snapshot.data.approvalWorkflow = (await storage.load())?.data.approvalWorkflow;
    expect(plan(snapshot, draft).changes.stockTakes[0].lines[0].variance).toBe(0);
    await engine.execute(fixturePost);
    snapshot.data.approvalWorkflow = (await storage.load())?.data.approvalWorkflow;
    expect(() => plan(snapshot, draft)).toThrow(/relevant activity changed/);
  });

  it('rejects a changed stock baseline even when current totals reconcile', () => {
    const snapshot = snapshotFixture();
    const draft = add(scope(snapshot), 5, 2);
    snapshot.data.inventory[0].currentStock++;
    snapshot.data.stockLevels[0].quantity++;
    snapshot.data.batches[0].quantity++;
    expect(() => plan(snapshot, draft)).toThrow(/changed after count capture/);
  });

  it('rejects intervening stock activity even when the quantity returned to its old value', () => {
    const snapshot = snapshotFixture();
    const draft = add(scope(snapshot), 5, 2);
    snapshot.data.adjustments.push({ id: 'after-capture', type: 'correction', itemId: item.id,
      warehouseId: first, quantity: 1, reason: 'Fixture', date: '2026-12-12' });
    expect(() => plan(snapshot, draft)).toThrow(/relevant activity changed/);
  });

  it('rejects tampered or omitted baseline lines and unauthorized approval states', () => {
    const snapshot = snapshotFixture();
    const draft = add(scope(snapshot), 5, 2);
    draft.scopes[0].lines[0].expected = 10;
    expect(() => plan(snapshot, draft)).toThrow(/recorded baseline/);
    draft.scopes[0].lines.pop();
    expect(() => plan(snapshot, draft)).toThrow(/every expected position/);
    const request = { ...makeRequest(add(scope(snapshot), 5, 2)), status: 'submitted' as const };
    expect(() => planStockTakePosting({ snapshot, request, actorId: maker, operationId: 'early' }, [], now)).toThrow(/approved/);
  });

  it('checks quantity policies without binary rounding or fractional discrete counts', () => {
    const snapshot = snapshotFixture();
    expect(() => add(scope(snapshot), 1.5)).toThrow(/precision/);
    const metric = { ...item, id: 'count-item', unit: 'kg', uqc: 'KGS', currentStock: 0.3 };
    snapshot.data.inventory = [metric];
    snapshot.data.stockLevels = [{ warehouseId: first, itemId: metric.id, quantity: 0.3 }];
    snapshot.data.batches = [
      { ...snapshot.data.batches[0], quantity: 0.1 },
      { ...snapshot.data.batches[1], quantity: 0.2 }
    ];
    const draft = appendStockCount(appendStockCount(scope(snapshot), 0, 0, 0.2, metric), 0, 1, 0.4, metric);
    const result = plan(snapshot, draft);
    expect(result.changes.inventory?.[0].currentStock).toBe(0.6);
    expect(result.changes.stockTakes[0].lines.map(row => row.variance)).toEqual([0.1, 0.2]);
  });

  it('does not post variance into an expired or recalled lot', () => {
    const snapshot = snapshotFixture();
    snapshot.data.batches[0].recalled = true;
    expect(() => plan(snapshot, add(scope(snapshot), 4, 2))).toThrow(/recalled or expired/);
    expect(plan(snapshot, add(scope(snapshot), 5, 2)).changes).not.toHaveProperty('batches');
    snapshot.data.batches[0].recalled = false;
    snapshot.data.batches[0].expiryDate = '2026-12-11';
    expect(() => plan(snapshot, add(scope(snapshot), 4, 2))).toThrow(/recalled or expired/);
  });

  it('rejects malformed payloads, duplicate scopes and sparse counts', () => {
    const draft = scope();
    expect(() => parseStockTakePayload({ ...draft, version: 2 })).toThrow(/requires/);
    expect(() => parseStockTakePayload({ ...draft, scopes: [draft.scopes[0], draft.scopes[0]] })).toThrow(/twice/);
    draft.scopes[0].lines[0].counts = Array(1);
    expect(() => parseStockTakePayload(draft)).toThrow(/count line/);
  });
});

describe('stock take approval contract', () => {
  it('uses the approved command boundary and posts effects exactly once', async () => {
    const storage = new MemorySnapshotStorage();
    const snapshot = snapshotFixture();
    type FixtureData = PersistedStoreData & { stockTakes: StockTakeRecord[] };
    (snapshot.data as FixtureData).stockTakes = [];
    await storage.save(snapshot);
    // Fixture models the coordinator's future normalized collection without changing shared files here.
    const policy = {
      makerPermissions: ['makeAdjustments'], postingPermissions: ['makeAdjustments'],
      writableCollections: ['stockTakes', 'inventory', 'stockLevels', 'batches', 'adjustments'],
      planPosting: (ctx: Parameters<typeof planStockTakePosting>[0]) =>
        planStockTakePosting(ctx, (ctx.snapshot.data as FixtureData).stockTakes, now)
    } as unknown as ApprovalPolicy;
    const engine = createApprovalEngine(storage, new Map([[STOCK_TAKE_KIND, policy]]));
    const create = { actorId: maker, expectedSnapshotRevision: 1, command: { action: 'create' as const, requestId: 'ST-fixture',
      commandId: 'start-fixture', kind: STOCK_TAKE_KIND, payload: stockTakeApprovalValue(add(scope(snapshot), 0, 2)) } };
    await expect(engine.execute({ ...create, actorId: viewer })).rejects.toMatchObject({ code: 'denied' });
    await engine.execute(create);
    await engine.execute({ actorId: maker, expectedSnapshotRevision: 2, command: {
      action: 'submit', requestId: 'ST-fixture', commandId: 'submit-fixture', expectedRevision: 1 } });
    const approving = { actorId: reviewer, expectedSnapshotRevision: 3, command: {
      action: 'approve' as const, requestId: 'ST-fixture', commandId: 'review-fixture', expectedRevision: 2, reason: 'Count checked' } };
    await expect(engine.execute({ ...approving, actorId: maker })).rejects.toMatchObject({ code: 'denied' });
    await engine.execute(approving);
    expect((await storage.load())?.data.inventory[0].currentStock).toBe(10);
    const posting = { actorId: maker, expectedSnapshotRevision: 4, command: {
      action: 'post' as const, requestId: 'ST-fixture', commandId: 'post-fixture', expectedRevision: 3 } };
    const receipt = await engine.execute(posting);
    expect(await engine.execute(posting)).toEqual({ ...receipt, replayed: true });
    const saved = (await storage.load())!;
    expect(saved.data.inventory[0].currentStock).toBe(5);
    expect((saved.data as FixtureData).stockTakes[0].lines[0].counted).toBe(0);
    expect(saved.data.auditLogs.filter(row => row.action === 'Approval post')).toHaveLength(1);
  });

  it('renders the posted report with counts and separate adjustment references', () => {
    const snapshot = snapshotFixture();
    const records = plan(snapshot, add(scope(snapshot), 0, 2)).changes.stockTakes;
    const markup = renderToStaticMarkup(React.createElement(StockTakePanel, {
      snapshot, records, actorId: viewer, canMake: false, canReview: false, canPost: false,
      onExecute: async () => { throw new Error('render must not execute'); }
    }));
    expect(markup).toContain('Posted variance reports');
    expect(markup).toContain('Expected 5 · Counted 0 · Variance -5');
    expect(markup).toContain('STADJ:approved-post:1');
  });

  it('renders the isolated panel without maker actions for a read-only operator', () => {
    const markup = renderToStaticMarkup(React.createElement(StockTakePanel, {
      snapshot: snapshotFixture(), actorId: viewer, canMake: false, canReview: false, canPost: false,
      onExecute: async () => { throw new Error('render must not execute'); }
    }));
    expect(markup).toContain('Stock Take and Variance');
    expect(markup).not.toContain('Capture expected stock');
    expect(markup).not.toContain('Post approved stock take');
  });
});
