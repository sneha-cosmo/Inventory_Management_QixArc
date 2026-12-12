import { describe, expect, it } from 'vitest';
import { planSaleStock } from '../src/rules/saleStockPosting';
import { workspaceInvoiceView, workspacePaymentAllowed } from '../src/services/workspaceCreditBalances';
import { approvalFixture } from './approvalEngineFixtures';
import type { Batch, StockLevel, SalesOrder } from '../src/types';

const day = '2026-09-01';
const inventory = [{ ...approvalFixture().data.inventory[0], id: 'item', currentStock: 12 }];
const locations = [{ id: 'main', name: 'Main', location: '' }, { id: 'east', name: 'East', location: '' }];
const levels: StockLevel[] = [{ itemId: 'item', warehouseId: 'main', quantity: 7 }, { itemId: 'item', warehouseId: 'east', quantity: 5 }];
const batch = (id: string, warehouseId: string, quantity: number, manufactureDate: string): Batch =>
  ({ id, itemId: 'item', warehouseId, quantity, batchNumber: id, manufactureDate, expiryDate: '2028-03-01' });
const sale = (quantity: number): SalesOrder['items'][number] => ({ itemId: 'item', quantity, rate: 50 });

describe('phase 3 physical sale depletion', () => {
  it('charges the exact warehouse used by FIFO and aggregates duplicate invoice lines once', () => {
    const batches = [batch('new', 'main', 7, day), batch('old', 'east', 5, '2026-08-01')];
    const input = structuredClone({ inventory, levels, batches });
    const result = planSaleStock(inventory, levels, batches, locations, [sale(2), sale(4)]);
    expect(result.inventory[0].currentStock).toBe(6);
    expect(result.stockLevels.map(row => row.quantity)).toEqual([6, 0]);
    expect(result.batches.map(row => row.quantity)).toEqual([6, 0]);
    expect({ inventory, levels, batches }).toEqual(input);
  });

  it('fails closed for historical item drift, inconsistent lot coverage and insufficient non-recalled stock', () => {
    expect(() => planSaleStock(inventory, [{ ...levels[0], quantity: 8 }, levels[1]], [], locations, [sale(1)])).toThrow(/disagree/);
    expect(() => planSaleStock(inventory, levels, [batch('excess', 'east', 6, day)], locations, [sale(1)])).toThrow(/exceeds its warehouse/);
    expect(() => planSaleStock(inventory, levels, [{ ...batch('held', 'main', 7, day), recalled: true }, batch('sale', 'east', 5, day)],
      locations, [sale(6)])).toThrow(/no unambiguous/);
  });

  it('handles uniquely allocated unbatched stock and refuses to guess between warehouses', () => {
    const batches = [batch('old', 'east', 5, day)];
    expect(planSaleStock(inventory, levels, batches, locations, [sale(7)]).stockLevels.map(row => row.quantity)).toEqual([5, 0]);
    expect(() => planSaleStock(inventory, levels, [], locations, [sale(1)])).toThrow(/no unambiguous/);
  });
});

describe('phase 3 payment guard', () => {
  it('applies persisted customer credit without changing original invoice and rejects excess payment', () => {
    const { data } = approvalFixture();
    const customerId = data.customers[0].id;
    data.salesOrders = [{ id: 'sale', customerId, customerName: 'Customer', date: day, status: 'delivered',
      totalAmount: 100, items: [] }];
    data.invoices = [{ id: 'invoice', orderId: 'sale', orderType: 'sales', date: day, dueDate: '2026-11-01',
      status: 'unpaid', totalAmount: 100, paidAmount: 0 }];
    data.payments = [];
    data.creditNotes = [{ id: 'credit', operationId: 'post', requestId: 'review', postedBy: 'admin', postedAt: day,
      returnId: 'return', customerId, invoiceId: 'invoice', lines: [], taxablePaise: 4000, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: 4000 }];
    const invoice = data.invoices[0], now = new Date('2026-09-20T09:00:00Z');
    expect(workspaceInvoiceView(data, invoice, now)).toMatchObject({ balance: 60, creditedAmount: 40, paymentBlocked: false });
    const payment = { id: 'pay', invoiceId: invoice.id, date: day, method: 'cash' as const };
    expect(workspacePaymentAllowed(data, { ...payment, amount: 60.01 }, now)).toBe(false);
    expect(workspacePaymentAllowed(data, { ...payment, amount: 60 }, now)).toBe(true);
    expect(workspacePaymentAllowed(data, { ...payment, amount: 0.001 }, now)).toBe(false);
    expect(invoice.totalAmount).toBe(100);
  });
});
