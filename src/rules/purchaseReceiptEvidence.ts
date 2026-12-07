import type { AuditLog } from '../types';
import { Clock } from './clock';

interface PurchaseReceiptEvidence {
  days: Set<string>;
  completionDays: Set<string>;
}

export function purchaseReceiptEvidence(logs: readonly AuditLog[]): Map<string, PurchaseReceiptEvidence> {
  const orders = new Map<string, PurchaseReceiptEvidence>();
  for (const log of logs) {
    if (log.action !== 'Goods Receipt' || log.entityType !== 'PurchaseOrder' || !log.entityId) continue;
    if (typeof log.timestamp !== 'string' || !log.timestamp.trim()) continue;
    const day = Clock.formatDate(log.timestamp);
    if (!day || Clock.offsetDaysString(0, day) !== day) continue;

    const prefix = 'Goods received for PO ' + log.entityId + ': ';
    const details = typeof log.details === 'string' ? log.details : '';
    const structured = details.startsWith('Goods received for PO ');
    const quantity = structured ? Number(details.slice(prefix.length).split(' ', 1)[0]) : 0;
    if (structured && (!details.startsWith(prefix) || !Number.isFinite(quantity) || quantity <= 0)) continue;

    const evidence = orders.get(log.entityId) ?? { days: new Set<string>(), completionDays: new Set<string>() };
    evidence.days.add(day);
    if (structured && details.endsWith('. Status updated to received.')) evidence.completionDays.add(day);
    orders.set(log.entityId, evidence);
  }
  return orders;
}
