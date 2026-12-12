import { describe, expect, it } from 'vitest';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import { parseSnapshot, serializeSnapshot, validateSnapshot } from '../src/persistence/snapshot';
import type { PostingRecords } from '../src/persistence/postingRecords';
import { createApprovalEngine, type ApprovalPolicy } from '../src/services/approvalEngine';
import type { ApprovalCommand } from '../src/rules/approvalWorkflow';
import { approvalFixture, maker, reviewer } from './approvalEngineFixtures';

describe('Phase 2 persisted producer contracts', () => {
  it('posts each record shape through the same engine and rejects dropped accounting records on reload', async () => {
    const storage = new MemorySnapshotStorage();
    await storage.save(approvalFixture());
    const money = { taxablePaise: 100, cgstPaise: 9, sgstPaise: 9, igstPaise: 0, totalPaise: 118 };
    const binding = (kind: string, payload: Partial<PostingRecords>): [string, ApprovalPolicy] => [kind, {
      makerPermissions: ['editInventory'], postingPermissions: ['editInventory'],
      writableCollections: Object.keys(payload) as (keyof PostingRecords)[],
      planPosting: () => ({ changes: payload, effectIds: Object.values(payload).flatMap(rows => rows.map(row => row.id)) })
    }];
    const stamped = (kind: string, id: string) => ({
      id, requestId: kind + ':request', operationId: kind + ':post',
      postedAt: approvalFixture().createdAt, postedBy: maker
    });
    const location = { itemId: 'item-1', warehouseId: 'wh-1' };
    const source = { invoiceId: 'invoice-1', customerId: 'customer-1' };
    const policies = new Map([
      binding('stock-take', { stockTakes: [{ ...stamped('stock-take', 'take-1'),
        lines: [{ ...location, expected: 4, counted: 4, variance: 0, counts: [3, 4] }] }] }),
      binding('sales-return', {
        salesReturns: [{ ...stamped('sales-return', 'return-1'), ...source, reason: 'Item damaged',
          lines: [{ ...location, lineIndex: 0, quantity: 1, resalableQuantity: 0, quarantine: [{ condition: 'damaged', quantity: 1 }] }] }],
        creditNotes: [{ ...stamped('sales-return', 'credit-1'), ...source, returnId: 'return-1', ...money,
          lines: [{ lineIndex: 0, itemId: location.itemId, quantity: 1, gstRate: 18, ...money }] }],
        returnDispositions: [{ ...stamped('sales-return', 'quarantine-1'), ...location, invoiceId: source.invoiceId,
          returnId: 'return-1', lineIndex: 0, condition: 'damaged', quantity: 1, status: 'quarantined' }]
      }),
      binding('customer-refund', { customerRefunds: [{ ...stamped('customer-refund', 'refund-1'), ...source,
        creditNoteId: 'credit-1', amountPaise: 118, method: 'cash', reference: 'cash-1' }] }),
      binding('purchase-return', { purchaseReturns: [{ ...stamped('purchase-return', 'purchase-1'), ...location,
        purchaseOrderId: 'po-1', supplierId: 'supplier-1', receiptAuditId: 'receipt-1', batchId: 'batch-1',
        quantity: 1, reason: 'Agreed return' }] }),
      binding('supplier-return-settlement', { supplierCredits: [{ ...stamped('supplier-return-settlement', 'settlement-1'),
        purchaseReturnId: 'purchase-1', supplierId: 'supplier-1', invoiceId: 'purchase-invoice', kind: 'credit',
        amountPaise: 118, evidenceReference: 'supplier-credit-1' }] })
    ]);
    const engine = createApprovalEngine(storage, policies);
    for (const kind of policies.keys()) {
      const requestId = kind + ':request';
      const steps: ApprovalCommand[] = [
        { action: 'create', commandId: kind + ':create', requestId, kind, payload: {} },
        { action: 'submit', commandId: kind + ':submit', requestId, expectedRevision: 1 },
        { action: 'approve', commandId: kind + ':approve', requestId, expectedRevision: 2, reason: 'Fixture verified' },
        { action: 'post', commandId: kind + ':post', requestId, expectedRevision: 3 }
      ];
      for (const command of steps) {
        await engine.execute({ actorId: command.action === 'approve' ? reviewer : maker,
          expectedSnapshotRevision: (await storage.load())!.revision, command });
      }
    }
    const snapshot = (await storage.load())!;
    expect(parseSnapshot(serializeSnapshot(snapshot))).toMatchObject({ valid: true, snapshot });
    const missing = structuredClone(snapshot);
    missing.data.creditNotes = [];
    expect(validateSnapshot(missing)).toMatchObject({ valid: false,
      errors: expect.arrayContaining([expect.stringMatching(/required business records/)]) });
    const recalculated = structuredClone(snapshot);
    recalculated.data.creditNotes![0].cgstPaise = 0;
    expect(validateSnapshot(recalculated).valid).toBe(false);
    const missingDisposition = structuredClone(snapshot);
    missingDisposition.data.returnDispositions = [];
    expect(validateSnapshot(missingDisposition).valid).toBe(false);
  });
});
