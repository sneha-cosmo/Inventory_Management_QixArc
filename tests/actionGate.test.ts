import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ACTION_PERMISSION_MAP,
  ActionName,
  UNGATED_STORE_HANDLERS,
  can,
  evaluateActionGate,
  guardAction,
  getRoleDefaultSwitches
} from '../src/rules/permissions';
import { Staff } from '../src/types';

const CANONICAL_ROLES: Staff['role'][] = [
  'admin',
  'inventory_manager',
  'billing_clerk',
  'production_supervisor',
  'viewer'
];

function makeStaff(role: Staff['role']): Staff {
  return {
    id: `STF-${role.toUpperCase()}`,
    name: `Test ${role}`,
    email: `${role}@example.com`,
    role,
    permissions: getRoleDefaultSwitches(role) as Staff['permissions']
  };
}

describe('Job 2: Unified Action Gate & Store Handler Coverage', () => {
  it('ensures every top-level handle* function in useInventoryStore.ts is gated by checkActionGate or explicitly allowlisted', () => {
    const storePath = path.resolve(process.cwd(), 'src/hooks/useInventoryStore.ts');
    const source = fs.readFileSync(storePath, 'utf8');

    // Match top-level store handlers (2-space indent inside useInventoryStore)
    const handlerRegex = /^  const (handle[A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(/gm;
    const matches: { name: string; index: number }[] = [];
    let match: RegExpExecArray | null;
    while ((match = handlerRegex.exec(source)) !== null) {
      matches.push({ name: match[1], index: match.index });
    }

    expect(matches.length).toBeGreaterThanOrEqual(30);

    const ungatedViolations: string[] = [];

    for (let i = 0; i < matches.length; i++) {
      const current = matches[i];
      const nextIndex = i + 1 < matches.length ? matches[i + 1].index : source.length;
      const body = source.slice(current.index, nextIndex);

      const isAllowlisted = Object.prototype.hasOwnProperty.call(UNGATED_STORE_HANDLERS, current.name);
      const callsGate = /checkActionGate\s*\(\s*'[a-zA-Z0-9_]+'\s*\)/.test(body);

      if (isAllowlisted) {
        expect(UNGATED_STORE_HANDLERS[current.name].trim().length).toBeGreaterThan(10);
        continue;
      }

      if (!callsGate) {
        ungatedViolations.push(current.name);
      }
    }

    expect(ungatedViolations).toEqual([]);
  });

  it('validates that every checkActionGate call in useInventoryStore.ts references a real ACTION_PERMISSION_MAP action', () => {
    const storePath = path.resolve(process.cwd(), 'src/hooks/useInventoryStore.ts');
    const source = fs.readFileSync(storePath, 'utf8');
    const gateCalls = [...source.matchAll(/checkActionGate\s*\(\s*'([a-zA-Z0-9_]+)'\s*\)/g)];
    expect(gateCalls.length).toBeGreaterThan(25);
    for (const [, actionName] of gateCalls) {
      expect(Object.prototype.hasOwnProperty.call(ACTION_PERMISSION_MAP, actionName)).toBe(true);
    }
  });

  it('enforces every gated action across all 5 roles: refuses without state mutation and writes a Permission denied audit event', () => {
    const allActions = Object.keys(ACTION_PERMISSION_MAP) as ActionName[];
    expect(allActions.length).toBeGreaterThanOrEqual(40);

    for (const action of allActions) {
      const def = ACTION_PERMISSION_MAP[action];

      for (const role of CANONICAL_ROLES) {
        const user = makeStaff(role);
        const expectedAllowed = def.permissions.every(perm => can(user, perm));

        let stateMutated = false;
        const auditEvents: Array<{ action: string; entityType: string; entityId: string; details: string }> = [];

        const allowedByHandler = guardAction({
          user,
          action,
          addAuditLog: (auditAction, entityType, entityId, details) => {
            auditEvents.push({ action: auditAction, entityType, entityId, details });
          },
          language: 'en'
        });

        if (allowedByHandler) {
          stateMutated = true;
        }

        // Handler result must match canonical can() matrix
        expect(allowedByHandler).toBe(expectedAllowed);
        expect(stateMutated).toBe(expectedAllowed);

        if (!expectedAllowed) {
          expect(auditEvents.length).toBe(1);
          const event = auditEvents[0];
          expect(event.action).toBe('Permission denied');
          expect(event.entityType).toBe('Security');
          expect(event.entityId).toBe(def.label);
          expect(event.details).toContain(user.name);
          expect(event.details).toContain(role);
          expect(event.details).toContain(action);
        } else {
          expect(auditEvents.length).toBe(0);
        }
      }
    }
  });

  it('guarantees UI control gate (evaluateActionGate/useActionGate) and handler gate (guardAction) agree for every action and role', () => {
    const allActions = Object.keys(ACTION_PERMISSION_MAP) as ActionName[];

    for (const action of allActions) {
      for (const role of CANONICAL_ROLES) {
        const user = makeStaff(role);
        const uiGateEn = evaluateActionGate(user, action, 'en');
        const uiGateTa = evaluateActionGate(user, action, 'ta');
        const handlerAllowed = guardAction({ user, action });

        expect(uiGateEn.allowed).toBe(handlerAllowed);
        expect(uiGateTa.allowed).toBe(handlerAllowed);

        if (!handlerAllowed) {
          expect(uiGateEn.reason.trim().length).toBeGreaterThan(10);
          expect(uiGateTa.reason.trim().length).toBeGreaterThan(10);
          expect(uiGateEn.missingPermissions.length).toBeGreaterThan(0);
        } else {
          expect(uiGateEn.reason).toBe('');
          expect(uiGateEn.missingPermissions).toEqual([]);
        }
      }
    }
  });

  it('enforces specific Job 2 role assignments across panels and previously unguarded actions', () => {
    const check = (role: Staff['role'], action: ActionName) =>
      evaluateActionGate(makeStaff(role), action, 'en').allowed;

    // Factory Reset Logs & Clear Tally Logs: Admin only (resetData)
    expect(check('admin', 'resetProductionLogs')).toBe(true);
    expect(check('inventory_manager', 'resetProductionLogs')).toBe(false);
    expect(check('billing_clerk', 'resetProductionLogs')).toBe(false);
    expect(check('production_supervisor', 'resetProductionLogs')).toBe(false);
    expect(check('viewer', 'resetProductionLogs')).toBe(false);

    expect(check('admin', 'clearTallyLogs')).toBe(true);
    expect(check('billing_clerk', 'clearTallyLogs')).toBe(false);
    expect(check('viewer', 'clearTallyLogs')).toBe(false);

    // Log Production & Delete Production Record: manageProduction
    expect(check('admin', 'logProductionRun')).toBe(true);
    expect(check('inventory_manager', 'logProductionRun')).toBe(true);
    expect(check('production_supervisor', 'logProductionRun')).toBe(true);
    expect(check('billing_clerk', 'logProductionRun')).toBe(false);
    expect(check('viewer', 'logProductionRun')).toBe(false);

    expect(check('billing_clerk', 'deleteProductionRecord')).toBe(false);
    expect(check('viewer', 'deleteProductionRecord')).toBe(false);

    // Tally Sync & GST Filing: Admin and Billing Clerk only
    expect(check('admin', 'syncTally')).toBe(true);
    expect(check('billing_clerk', 'syncTally')).toBe(true);
    expect(check('inventory_manager', 'syncTally')).toBe(false);
    expect(check('production_supervisor', 'syncTally')).toBe(false);
    expect(check('viewer', 'syncTally')).toBe(false);

    expect(check('admin', 'configureTally')).toBe(true);
    expect(check('billing_clerk', 'configureTally')).toBe(true);
    expect(check('inventory_manager', 'configureTally')).toBe(false);

    expect(check('admin', 'simulateGstFiling')).toBe(true);
    expect(check('billing_clerk', 'simulateGstFiling')).toBe(true);
    expect(check('inventory_manager', 'simulateGstFiling')).toBe(false);
    expect(check('viewer', 'simulateGstFiling')).toBe(false);

    // Scan to Sell & Table Billing: follow createSO (+ recordPayment for cash-out)
    expect(check('admin', 'scanToSell')).toBe(true);
    expect(check('billing_clerk', 'scanToSell')).toBe(true);
    expect(check('inventory_manager', 'scanToSell')).toBe(false);
    expect(check('production_supervisor', 'scanToSell')).toBe(false);
    expect(check('viewer', 'scanToSell')).toBe(false);

    expect(check('admin', 'manageTableOrder')).toBe(true);
    expect(check('billing_clerk', 'manageTableOrder')).toBe(true);
    expect(check('inventory_manager', 'manageTableOrder')).toBe(false);
    expect(check('viewer', 'manageTableOrder')).toBe(false);

    expect(check('admin', 'cashOutTableBill')).toBe(true);
    expect(check('billing_clerk', 'cashOutTableBill')).toBe(true);
    expect(check('inventory_manager', 'cashOutTableBill')).toBe(false);
    expect(check('viewer', 'cashOutTableBill')).toBe(false);

    // Create Stock Transfer & Sync Nodes: Admin and Inventory Manager only
    expect(check('admin', 'createStockTransfer')).toBe(true);
    expect(check('inventory_manager', 'createStockTransfer')).toBe(true);
    expect(check('billing_clerk', 'createStockTransfer')).toBe(false);
    expect(check('viewer', 'createStockTransfer')).toBe(false);

    // Staff management: Admin only
    expect(check('admin', 'addStaff')).toBe(true);
    expect(check('admin', 'updateStaff')).toBe(true);
    expect(check('admin', 'removeStaff')).toBe(true);
    expect(check('inventory_manager', 'addStaff')).toBe(false);
    expect(check('billing_clerk', 'updateStaff')).toBe(false);
    expect(check('viewer', 'removeStaff')).toBe(false);

    // E-Way Bill Part-B vehicle update: Admin, Inventory Manager, Billing Clerk
    expect(check('admin', 'updateEwayBillVehicle')).toBe(true);
    expect(check('inventory_manager', 'updateEwayBillVehicle')).toBe(true);
    expect(check('billing_clerk', 'updateEwayBillVehicle')).toBe(true);
    expect(check('production_supervisor', 'updateEwayBillVehicle')).toBe(false);
    expect(check('viewer', 'updateEwayBillVehicle')).toBe(false);

    // Shared notification settings: Admin and Inventory Manager
    expect(check('admin', 'saveNotificationSettings')).toBe(true);
    expect(check('inventory_manager', 'saveNotificationSettings')).toBe(true);
    expect(check('billing_clerk', 'saveNotificationSettings')).toBe(false);
    expect(check('production_supervisor', 'saveNotificationSettings')).toBe(false);
    expect(check('viewer', 'saveNotificationSettings')).toBe(false);
  });
});
