import { can, type UserLike } from './permissions';
import { purchaseReceiptEvidence } from './purchaseReceiptEvidence';
import type { AuditLog, Batch, InventoryItem, PurchaseOrder, Warehouse } from '../types';

export function canViewAuditHistory(user: UserLike | null | undefined): boolean {
  return can(user, 'manageAuditLogs');
}

interface ReceiptSource {
  auditLogs: readonly AuditLog[];
  purchaseOrders: readonly PurchaseOrder[];
  inventory: readonly InventoryItem[];
  warehouses: readonly Warehouse[];
  batches: readonly Batch[];
}

/** Receipt evidence for reports only. Return posting still verifies the original records. */
export function purchaseReceiptReportEvents(source: ReceiptSource): AuditLog[] {
  const { auditLogs, purchaseOrders, inventory, warehouses, batches } = source;
  return auditLogs.flatMap(log => {
    if (!purchaseReceiptEvidence([log]).has(log.entityId)) return [];
    const orders = purchaseOrders.filter(row => row.id === log.entityId);
    if (orders.length !== 1) return [];
    const entry = { id: log.id, action: log.action, entityType: log.entityType, entityId: log.entityId,
      timestamp: log.timestamp, details: '' };
    const prefix = 'Goods received for PO ' + log.entityId + ': ';
    // Legacy events provide a date only. Never pass their free text or operator fields.
    if (typeof log.details !== 'string' || !log.details.startsWith(prefix)) return [entry];
    const [amount] = log.details.slice(prefix.length).split(' ', 1);
    if (!/^\d+(\.\d+)?$/.test(amount)) return [];
    const itemId = orders[0].items[0]?.itemId;
    const items = inventory.filter(row => row.id === itemId);
    if (items.length !== 1) return [];
    const item = items[0];
    const itemPrefix = prefix + amount + ' ' + (item.unit || 'units') + ' of ' + (item.name || 'item') + ' delivered to ';
    for (const batch of batches) {
      if (batch.itemId !== itemId) continue;
      const warehouse = warehouses.find(row => row.id === batch.warehouseId);
      if (!warehouse) continue;
      const expected = itemPrefix + (warehouse.name || warehouse.id) + ' under Batch Lot #' +
        batch.batchNumber + '. Status updated to ';
      if (log.details === expected + 'received.' || log.details === expected + 'partially_received.') {
        return [{ ...entry, details: log.details }];
      }
    }
    // Evidence that cannot be tied to a current lot still supplies a date, without a completion claim.
    return [entry];
  });
}
