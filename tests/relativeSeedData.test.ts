import { afterEach, describe, expect, it } from 'vitest';
import { createSeedData } from '../src/constants';
import { classifyStockAging, calculateDaysSinceMovement } from '../src/rules/aging';
import { Clock } from '../src/rules/clock';
import { classifyExpiry } from '../src/rules/expiry';
import { computeInvoiceStatus } from '../src/rules/invoice';
import { calculateExpiryStatus } from '../src/utils/batchImport';

function measureSeedAtClock(anchorDate: string) {
  Clock.setCurrentDate(anchorDate);
  const now = Clock.getCurrentDate();
  const seed = createSeedData();

  const batchMetrics = seed.batches.map(batch => {
    const expiryRule = classifyExpiry(batch.expiryDate, now);
    const batchImport = calculateExpiryStatus(batch.expiryDate, now);
    return {
      id: batch.id,
      diffDays: expiryRule.diffDays,
      status: expiryRule.status,
      batchImportDiffDays: batchImport.diffDays,
      batchImportStatus: batchImport.status
    };
  });

  const invoiceMetrics = seed.invoices.map(inv => {
    const daysUntilDue = Clock.diffInDays(inv.dueDate, now);
    const daysOverdue = Math.max(0, -daysUntilDue);
    const computedStatus = computeInvoiceStatus(
      inv.totalAmount,
      inv.paidAmount,
      inv.dueDate,
      inv.status,
      now
    );
    return {
      id: inv.id,
      daysSinceIssue: -Clock.diffInDays(inv.date, now),
      daysUntilDue,
      daysOverdue,
      computedStatus
    };
  });

  const agingMetrics = seed.inventory.map(item => {
    const salesDates = seed.salesOrders
      .filter(so => so.items.some(soi => soi.itemId === item.id))
      .map(so => so.date);
    const productionDates = seed.orders
      .filter(o => o.status === 'completed' && o.items.some(oi => oi.itemId === item.id))
      .map(o => o.date);
    const poDates = seed.purchaseOrders
      .filter(po => po.status === 'received' && po.items.some(poi => poi.itemId === item.id))
      .map(po => po.date);

    const allDates = [...salesDates, ...productionDates, ...poDates];
    let lastDate = '';
    if (allDates.length > 0) {
      allDates.sort((a, b) => Clock.parse(b) - Clock.parse(a));
      lastDate = allDates[0];
    } else {
      if (item.id === '4') lastDate = Clock.offsetDaysString(-190);
      else if (item.id === '5') lastDate = Clock.offsetDaysString(-130);
      else if (item.id === '6') lastDate = Clock.offsetDaysString(-45);
      else lastDate = Clock.offsetDaysString(-18);
    }

    const daysSinceLastMovement = calculateDaysSinceMovement(lastDate, now);
    const agingBucket = classifyStockAging(daysSinceLastMovement);
    const deadStockStatus =
      daysSinceLastMovement >= 60 ? 'dead' : daysSinceLastMovement >= 30 ? 'slow' : 'healthy';

    return {
      id: item.id,
      daysSinceLastMovement,
      agingBucket,
      deadStockStatus
    };
  });

  const adjustmentDaysAgo = seed.adjustments.map(adj => ({
    id: adj.id,
    daysAgo: -Clock.diffInDays(adj.date, now)
  }));

  const transferDaysAgo = seed.transfers.map(trf => ({
    id: trf.id,
    daysAgo: -Clock.diffInDays(trf.date, now),
    status: trf.status
  }));

  return {
    sampleDateStrings: {
      firstBatchExpiry: seed.batches[0].expiryDate,
      firstInvoiceDue: seed.invoices[0].dueDate
    },
    relative: {
      batchMetrics,
      invoiceMetrics,
      agingMetrics,
      adjustmentDaysAgo,
      transferDaysAgo
    }
  };
}

describe('Relative Seed Data Proof', () => {
  afterEach(() => {
    Clock.resetClock();
  });

  it('produces identical relative quantities and statuses under 2026-11-07 and 2028-03-01', () => {
    const run2026 = measureSeedAtClock('2026-11-07');
    const run2028 = measureSeedAtClock('2028-03-01');

    // Sanity check: underlying ISO date strings truly shifted between the two clocks
    expect(run2026.sampleDateStrings.firstBatchExpiry).not.toBe(
      run2028.sampleDateStrings.firstBatchExpiry
    );
    expect(run2026.sampleDateStrings.firstInvoiceDue).not.toBe(
      run2028.sampleDateStrings.firstInvoiceDue
    );

    // Every relative quantity (days to expiry, days overdue, days since last movement, and status) is identical
    expect(run2026.relative).toEqual(run2028.relative);

    // Spot-check that meaningful coverage exists across batches, invoices, and inventory items
    expect(run2026.relative.batchMetrics.length).toBeGreaterThanOrEqual(7);
    expect(run2026.relative.invoiceMetrics.find(i => i.id === 'INV-002')?.computedStatus).toBe('overdue');
    expect(run2026.relative.invoiceMetrics.find(i => i.id === 'INV-002')?.daysOverdue).toBe(4);
    expect(run2026.relative.agingMetrics.find(i => i.id === '4')?.deadStockStatus).toBe('dead');
    expect(run2026.relative.agingMetrics.find(i => i.id === '4')?.agingBucket).toBe('180+');
  });
});
