import { createSeedData } from '../src/constants';
import { buildDefaultStockLevels, buildSnapshot } from '../src/persistence/snapshot';
import type { SnapshotStorage } from '../src/persistence/snapshotStorage';
import { Clock } from '../src/rules/clock';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';
import { createApprovalEngine, type ApprovalPolicy, type ExecuteApprovalOptions } from '../src/services/approvalEngine';

export const maker = 'approval-fixture-maker';
export const reviewer = 'approval-fixture-reviewer';
export const viewer = 'approval-fixture-viewer';

export function approvalFixture() {
  const seed = createSeedData();
  return buildSnapshot({
    createdAt: Clock.getCurrentDate().toISOString(), revision: 1,
    data: { ...seed, stockLevels: buildDefaultStockLevels(seed.inventory), adaptiveSettings: {}, userNotificationStates: {},
      staff: [{ id: maker, name: 'Maker', email: '', role: 'inventory_manager' },
        { id: reviewer, name: 'Reviewer', email: '', role: 'admin' },
        { id: viewer, name: 'Viewer', email: '', role: 'viewer' }],
      notificationSettings: DEFAULT_NOTIFICATION_SETTINGS, taxSettings: DEFAULT_TAX_SETTINGS, ewbSettings: DEFAULT_EWAY_BILL_SETTINGS }
  });
}

export function fixturePolicy(planPosting?: ApprovalPolicy['planPosting']): ApprovalPolicy {
  return {
    makerPermissions: ['editInventory'], postingPermissions: ['editInventory'], writableCollections: ['categories'],
    planPosting: planPosting ?? (input => ({
      changes: { categories: [...input.snapshot.data.categories, { id: input.operationId, name: 'Approval fixture effect' }] },
      effectIds: ['category:' + input.operationId]
    }))
  };
}

export const create: ExecuteApprovalOptions = {
  actorId: maker, expectedSnapshotRevision: 1,
  command: { action: 'create', commandId: 'fixture-create', requestId: 'fixture-approval', kind: 'fixture', payload: { title: 'Fixture', count: 2 } }
};
export const submit: ExecuteApprovalOptions = {
  actorId: maker, expectedSnapshotRevision: 2,
  command: { action: 'submit', commandId: 'fixture-submit', requestId: 'fixture-approval', expectedRevision: 1 }
};
export const approve: ExecuteApprovalOptions = {
  actorId: reviewer, expectedSnapshotRevision: 3,
  command: { action: 'approve', commandId: 'fixture-approve', requestId: 'fixture-approval', expectedRevision: 2, reason: 'Fixture evidence verified' }
};
export const post: ExecuteApprovalOptions = {
  actorId: maker, expectedSnapshotRevision: 4,
  command: { action: 'post', commandId: 'fixture-post', requestId: 'fixture-approval', expectedRevision: 3 }
};

export async function seedApproval(storage: SnapshotStorage, policy = fixturePolicy()) {
  await storage.save(approvalFixture());
  const engine = createApprovalEngine(storage, new Map([['fixture', policy]]));
  await engine.execute(create);
  await engine.execute(submit);
  await engine.execute(approve);
  return engine;
}
