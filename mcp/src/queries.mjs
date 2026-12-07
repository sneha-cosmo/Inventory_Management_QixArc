import * as z from 'zod/v4';
import { Clock } from '../../src/rules/clock.ts';
import { invoiceView } from '../../src/rules/derived.ts';
import { classifyExpiry } from '../../src/rules/expiry.ts';
import { calculateReorderLevel } from '../../src/rules/stock.ts';
import { describeSource, sourceSchema } from './backup.mjs';

const key = z.string().min(1).max(160)
  .refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value));
const name = z.string().trim().min(1).max(240).refine(value => !/[\u0000-\u001f\u007f]/u.test(value));
const amount = z.number().min(0).max(1e12);
const signedQuantity = z.number().min(-1e12).max(1e12);
const day = z.iso.date();

const product = z.object({
  id: key,
  name,
  sku: key,
  unit: key,
  currentStock: signedQuantity,
  barcode: z.unknown().optional().transform(value => {
    const parsed = key.safeParse(value);
    return parsed.success ? parsed.data : null;
  }),
});
const reorder = z.object({
  id: key,
  minStock: amount,
  dailyConsumption: amount,
  leadTime: amount,
  safetyStock: amount,
});
const warehouse = z.object({ id: key, name });
const stockLevel = z.object({ itemId: key, warehouseId: key, quantity: amount });
const batch = z.object({
  id: key,
  itemId: key,
  batchNumber: key,
  warehouseId: key,
  expiryDate: z.unknown().optional().transform(value => {
    const parsed = day.safeParse(value);
    return parsed.success ? parsed.data : null;
  }),
  quantity: amount,
  recalled: z.boolean().optional(),
});
const batchOutputShape = { ...batch.shape, expiryDate: day.nullable() };
const invoice = z.object({
  id: key, orderId: key, orderType: z.literal('sales'), date: day, dueDate: day,
  totalAmount: amount, paidAmount: amount,
  status: z.enum(['draft', 'unpaid', 'partial', 'paid', 'overdue', 'void']),
});
const payment = z.object({
  id: key, invoiceId: key, date: day, amount,
  method: z.enum(['cash', 'bank_transfer', 'check', 'other']),
});
const salesOrder = z.object({ id: key, customerId: key });
const customer = z.object({ id: key, name });
const receipt = z.object({ itemId: key, rate: amount, receivedQuantity: amount.positive() });

const pageFields = {
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(10_000_000).default(0),
};

export const lowStockInput = z.strictObject(pageFields);
export const overdueInput = z.strictObject({ ...pageFields, customerId: key.optional() });
export const expiryInput = z.strictObject({
  ...pageFields,
  days: z.number().int().min(0).max(365).optional(),
  warehouseId: key.optional(),
  includeExpired: z.boolean().default(true),
  includeRecalled: z.boolean().default(false),
});
export const valuationInput = z.strictObject(pageFields);
export const productInput = z.strictObject({
  ...pageFields,
  itemId: key.optional(),
  sku: key.optional(),
  barcode: key.optional(),
}).refine(input => [input.itemId, input.sku, input.barcode].filter(Boolean).length === 1, {
  message: 'Provide exactly one itemId, sku or barcode.',
});

const common = {
  source: sourceSchema,
  warnings: z.array(z.string()),
};
const page = {
  total: z.number().int(),
  nextOffset: z.number().int().nullable(),
};
const productLabel = {
  itemId: key,
  sku: key,
  name,
  unit: key,
  recordedOnHand: z.number(),
};
const batchExpiry = {
  daysToExpiry: z.number().int().nullable(),
  status: z.enum(['Expired', 'Critical', 'Near Expiry', 'Healthy', 'Unknown']),
};

const balanceSummary = {
  recordedWarehouseTotal: z.number().nullable(),
  warehouseMismatch: z.boolean().nullable(),
};
export const lowStockOutput = z.object({
  ...common, ...page,
  rows: z.array(z.object({
    ...productLabel, ...balanceSummary,
    minStock: amount,
    reorderLevel: z.number(),
    reorderQuantity: z.number(),
  })),
});
export const overdueOutput = z.object({
  ...common, ...page,
  rows: z.array(z.object({
    invoiceId: key, customerId: key.nullable(), customerName: name.nullable(),
    dueDate: day, daysOverdue: z.number().int(), balance: z.number(), currency: z.literal('INR'),
  })),
});
export const expiryOutput = z.object({
  ...common, ...page,
  days: z.number().int(),
  rows: z.array(z.object({
    ...batchOutputShape,
    productName: name,
    sku: key,
    unit: key,
    warehouseName: name.nullable(),
    ...batchExpiry,
  })),
});
export const valuationOutput = z.object({
  ...common, ...page,
  currency: z.literal('INR'),
  method: z.literal('weighted_average_recorded_receipts'),
  estimatedKnownCostSubtotal: z.number(),
  pricedProducts: z.number().int(),
  unpricedProducts: z.number().int(),
  rows: z.array(z.object({
    ...productLabel, ...balanceSummary,
    recordedReceiptQuantity: z.number(),
    estimatedUnitCost: z.number().nullable(),
    estimatedValue: z.number().nullable(),
  })),
});
export const productOutput = z.object({
  ...common, ...page,
  rows: z.array(z.object({
    ...productLabel, ...balanceSummary,
    barcode: key.nullable(),
    warehouseCount: z.number().int(),
    warehouses: z.array(z.object({ warehouseId: key, name: name.nullable(), quantity: amount })),
    batchCount: z.number().int(),
    recordedBatchTotal: z.number().nullable(),
    batchCoverageMismatch: z.boolean().nullable(),
    batches: z.array(z.object({ ...batchOutputShape, ...batchExpiry })),
  })),
});

/**
 * @template {z.ZodType} S
 * @param {S} schema
 * @param {unknown[]} values
 * @returns {{ rows: z.output<S>[], rejected: number }}
 */
function validateRows(schema, values) {
  const rows = [];
  let rejected = 0;
  for (const raw of values) {
    const parsed = schema.safeParse(raw);
    if (parsed.success) rows.push(parsed.data);
    else rejected++;
  }
  return { rows, rejected };
}

/**
 * @template T
 * @param {T[]} rows
 * @param {{ limit: number, offset: number }} input
 */
function paginate(rows, input) {
  const { offset, limit } = input;
  const end = offset + limit;
  return {
    rows: rows.slice(offset, end),
    total: rows.length,
    nextOffset: end < rows.length ? end : null,
  };
}

const byText = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const productOrder = (left, right) => byText(left.sku, right.sku) || byText(left.itemId, right.itemId);
const roundMoney = value => Math.round(value * 100) / 100;

/** @param {z.infer<typeof product>} item */
function label(item) {
  return { itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, recordedOnHand: item.currentStock };
}

/** @param {string | null} expiryDate @param {Date} at */
function expiryStatus(expiryDate, at) {
  if (expiryDate === null) return { status: /** @type {const} */ ('Unknown'), daysToExpiry: null };
  const { status, diffDays } = classifyExpiry(expiryDate, at);
  return { status, daysToExpiry: diffDays };
}

function warnSkipped(warnings, count, records) {
  if (count) warnings.push('Skipped ' + count + ' invalid or unlinked ' + records + '.');
}

/** @param {Awaited<ReturnType<import('./backup.mjs').loadBackup>>} backup */
export function createQueries(backup, { now = () => new Date(), staleAfterHours = 24 } = {}) {
  const { data, source } = backup;
  const products = validateRows(product, data.inventory);
  const reorderInputs = validateRows(reorder, data.inventory);
  const reorderById = new Map(reorderInputs.rows.map(row => [row.id, row]));
  const warehouses = validateRows(warehouse, data.warehouses);
  const productsById = new Map(products.rows.map(row => [row.id, row]));
  const warehousesById = new Map(warehouses.rows.map(row => [row.id, row.name]));
  const balances = new Map();
  const incompleteBalances = new Set();
  let invalidBalances = 0;
  for (const candidate of data.stockLevels) {
    const parsed = stockLevel.safeParse(candidate);
    if (!parsed.success || !productsById.has(candidate.itemId)) {
      invalidBalances++;
      incompleteBalances.add(candidate.itemId);
      continue;
    }
    const row = parsed.data;
    const rows = balances.get(row.itemId) ?? [];
    rows.push({ warehouseId: row.warehouseId, name: warehousesById.get(row.warehouseId) ?? null, quantity: row.quantity });
    balances.set(row.itemId, rows);
  }

  /** @param {z.infer<typeof product>} item */
  const stock = item => {
    const rows = balances.get(item.id) ?? [];
    const recordedWarehouseTotal = incompleteBalances.has(item.id) ? null
      : rows.reduce((total, row) => total + row.quantity, 0);
    return {
      recordedWarehouseTotal,
      warehouseMismatch: recordedWarehouseTotal === null ? null
        : Math.abs(recordedWarehouseTotal - item.currentStock) > 1e-8 * Math.max(1, Math.abs(item.currentStock)),
    };
  };

  /** @type {z.infer<typeof batch>[]} */
  const batches = [];
  /** @type {Map<string, z.infer<typeof batch>[]>} */
  const batchesByItem = new Map();
  const incompleteBatches = new Set();
  let invalidBatches = 0;
  for (const candidate of data.batches) {
    const parsed = batch.safeParse(candidate);
    if (!parsed.success) {
      invalidBatches++;
      incompleteBatches.add(candidate.itemId);
      continue;
    }
    batches.push(parsed.data);
    const rows = batchesByItem.get(parsed.data.itemId) ?? [];
    rows.push(parsed.data);
    batchesByItem.set(parsed.data.itemId, rows);
  }
  const invoices = validateRows(invoice, data.invoices.filter(row => row.orderType !== 'purchase'));
  const salesOrders = validateRows(salesOrder, data.salesOrders);
  const ordersById = new Map(salesOrders.rows.map(row => [row.id, row]));
  const customers = validateRows(customer, data.customers);
  const customersById = new Map(customers.rows.map(row => [row.id, row.name]));
  const paymentsByInvoiceId = new Map();
  const incompleteInvoices = new Set();
  let invalidPayments = 0;
  for (const candidate of data.payments) {
    const parsed = payment.safeParse(candidate);
    if (!parsed.success) {
      invalidPayments++;
      incompleteInvoices.add(candidate.invoiceId);
      continue;
    }
    const row = parsed.data;
    const payments = paymentsByInvoiceId.get(row.invoiceId) ?? [];
    payments.push(row);
    paymentsByInvoiceId.set(row.invoiceId, payments);
  }

  const receiptTotals = new Map();
  let invalidReceipts = 0;
  for (const order of data.purchaseOrders) {
    if (order.status !== 'received' && order.status !== 'partially_received') continue;
    if (!Array.isArray(order.items) || !order.items.length) {
      invalidReceipts++;
      continue;
    }
    for (const line of order.items) {
      // A zero receipt is expected on an untouched line of a partially received PO.
      if (line?.receivedQuantity === 0) continue;
      const parsed = receipt.safeParse(line);
      if (!parsed.success || !productsById.has(parsed.data.itemId)) {
        invalidReceipts++;
        continue;
      }
      const row = parsed.data;
      const previous = receiptTotals.get(row.itemId) ?? { quantity: 0, cost: 0 };
      receiptTotals.set(row.itemId, {
        quantity: previous.quantity + row.receivedQuantity,
        cost: previous.cost + row.rate * row.receivedQuantity,
      });
    }
  }

  const configuredExpiry = z.number().int().min(0).max(365).safeParse(data.notificationSettings.nearExpiryDays);
  const defaultExpiryDays = configuredExpiry.success ? configuredExpiry.data : 30;
  const productWarnings = () => {
    const warnings = [];
    warnSkipped(warnings, products.rejected, 'product records');
    warnSkipped(warnings, invalidBalances, 'warehouse stock records');
    return warnings;
  };

  /** @template T @param {(at: Date) => T} compute */
  function report(compute) {
    const at = now();
    const previous = Clock.getBusinessTimezone();
    // This is synchronous. Do not introduce awaits while the shared Clock is configured.
    Clock.setBusinessTimezone(source.timezone);
    try {
      return { source: describeSource(source, at, staleAfterHours), ...compute(at) };
    } finally {
      Clock.setBusinessTimezone(previous);
    }
  }

  return {
    /** @param {z.infer<typeof lowStockInput>} input */
    lowStock(input) {
      return report(() => {
        const warnings = productWarnings();
        warnSkipped(warnings, reorderInputs.rejected, 'reorder inputs');
        const rows = products.rows.flatMap(item => {
          const values = reorderById.get(item.id);
          if (!values) return [];
          const configured = amount.positive().safeParse(data.adaptiveSettings[item.id]);
          const multiplier = configured.success ? configured.data : 1;
          const level = calculateReorderLevel(values.dailyConsumption, values.leadTime, values.safetyStock * multiplier);
          if (item.currentStock > level) return [];
          return [{
            ...label(item), ...stock(item), minStock: values.minStock,
            reorderLevel: Math.round(level * 10) / 10,
            reorderQuantity: Math.round((level - item.currentStock) * 10) / 10,
          }];
        }).sort((left, right) => right.reorderQuantity - left.reorderQuantity || productOrder(left, right));
        return { warnings, ...paginate(rows, input) };
      });
    },
    /** @param {z.infer<typeof overdueInput>} input */
    overdue(input) {
      return report(at => {
        const warnings = [];
        warnSkipped(warnings, invoices.rejected, 'sales invoices');
        warnSkipped(warnings, invalidPayments, 'payment records');
        warnSkipped(warnings, salesOrders.rejected, 'sales order records');
        warnSkipped(warnings, customers.rejected, 'customer records');
        let missingCustomer = 0;
        let incompletePayments = 0;
        const rows = invoices.rows.flatMap(row => {
          if (incompleteInvoices.has(row.id)) {
            incompletePayments++;
            return [];
          }
          const view = invoiceView(row, paymentsByInvoiceId.get(row.id) ?? [], at);
          if (view.status !== 'overdue') return [];
          const customerId = ordersById.get(row.orderId)?.customerId ?? null;
          if (input.customerId && input.customerId !== customerId) return [];
          const customerName = customerId === null ? null : customersById.get(customerId) ?? null;
          if (customerName === null) missingCustomer++;
          return [{
            invoiceId: row.id, customerId, customerName, dueDate: row.dueDate,
            daysOverdue: view.daysOverdue, balance: view.balance, currency: /** @type {const} */ ('INR'),
          }];
        }).sort((a, b) => b.daysOverdue - a.daysOverdue || byText(a.invoiceId, b.invoiceId));
        if (missingCustomer) warnings.push(missingCustomer + ' overdue invoices lack a validated customer link.');
        if (incompletePayments) warnings.push('Excluded ' + incompletePayments + ' invoices with invalid linked payments.');
        return { warnings, ...paginate(rows, input) };
      });
    },
    /** @param {z.infer<typeof expiryInput>} input */
    expiring(input) {
      return report(at => {
        const warnings = [];
        const days = input.days ?? defaultExpiryDays;
        let orphaned = 0;
        const rows = batches.flatMap(row => {
          const item = productsById.get(row.itemId);
          if (!item) {
            orphaned++;
            return [];
          }
          if (row.quantity === 0 || (row.recalled && !input.includeRecalled)) return [];
          if (input.warehouseId && row.warehouseId !== input.warehouseId) return [];
          const expiry = expiryStatus(row.expiryDate, at);
          if (expiry.daysToExpiry !== null &&
              (expiry.daysToExpiry > days || (expiry.daysToExpiry < 0 && !input.includeExpired))) return [];
          return [{
            ...row, productName: item.name, sku: item.sku, unit: item.unit,
            warehouseName: warehousesById.get(row.warehouseId) ?? null,
            ...expiry,
          }];
        }).sort((a, b) => (a.daysToExpiry ?? Infinity) - (b.daysToExpiry ?? Infinity) || byText(a.id, b.id));
        warnSkipped(warnings, invalidBatches + orphaned, 'batch records');
        if (rows.some(row => row.status === 'Unknown')) warnings.push('One or more batches have missing or invalid expiry dates.');
        return { days, warnings, ...paginate(rows, input) };
      });
    },
    /** @param {z.infer<typeof valuationInput>} input */
    valuation(input) {
      return report(() => {
        const warnings = productWarnings();
        warnSkipped(warnings, invalidReceipts, 'receipt cost records');
        const rows = products.rows.map(item => {
          const totals = receiptTotals.get(item.id);
          const cost = totals ? totals.cost / totals.quantity : null;
          return {
            ...label(item), ...stock(item),
            recordedReceiptQuantity: totals?.quantity ?? 0,
            estimatedUnitCost: cost === null ? null : roundMoney(cost),
            estimatedValue: cost === null || item.currentStock < 0 ? null : roundMoney(cost * item.currentStock),
          };
        }).sort(productOrder);
        const priced = rows.filter(row => row.estimatedValue !== null);
        return {
          currency: /** @type {const} */ ('INR'),
          method: /** @type {const} */ ('weighted_average_recorded_receipts'),
          estimatedKnownCostSubtotal: roundMoney(priced.reduce((total, row) => total + row.estimatedValue, 0)),
          pricedProducts: priced.length,
          unpricedProducts: rows.length - priced.length,
          warnings,
          ...paginate(rows, input),
        };
      });
    },
    /** @param {z.infer<typeof productInput>} input */
    product(input) {
      return report(at => {
        const warnings = productWarnings();
        const rows = products.rows.filter(item => {
          if (input.itemId) return item.id === input.itemId;
          if (input.sku) return item.sku.toLowerCase() === input.sku.toLowerCase();
          return item.barcode === input.barcode;
        });
        const projected = rows.map(item => {
          const byWarehouse = [...(balances.get(item.id) ?? [])].sort((left, right) => byText(left.warehouseId, right.warehouseId));
          const itemBatches = batchesByItem.get(item.id) ?? [];
          const byBatch = itemBatches.map(row => ({ ...row, ...expiryStatus(row.expiryDate, at) }))
            .sort((a, b) => (a.daysToExpiry ?? Infinity) - (b.daysToExpiry ?? Infinity) || byText(a.id, b.id));
          const recordedBatchTotal = incompleteBatches.has(item.id) ? null
            : itemBatches.reduce((quantity, row) => quantity + row.quantity, 0);
          return {
            ...label(item), ...stock(item), barcode: item.barcode,
            warehouseCount: byWarehouse.length,
            warehouses: byWarehouse.slice(0, 100),
            batchCount: byBatch.length,
            recordedBatchTotal,
            batchCoverageMismatch: recordedBatchTotal === null ? null
              : Math.abs(recordedBatchTotal - item.currentStock) > 1e-8 * Math.max(1, Math.abs(item.currentStock)),
            batches: byBatch.slice(0, 100),
          };
        }).sort(productOrder);
        if (projected.length > 1) warnings.push('Multiple products match the lookup. Search by item ID for one product.');
        if (projected.some(row => row.warehouseCount > 100 || row.batchCount > 100)) {
          warnings.push('Warehouse and batch detail is capped at 100 rows each per product.');
        }
        if (projected.some(row => row.recordedBatchTotal === null)) warnings.push('Some batch records were invalid.');
        if (projected.some(row => row.batchCoverageMismatch)) warnings.push('Recorded batch totals differ from item on-hand. Differences can include unbatched stock.');
        return { warnings, ...paginate(projected, input) };
      });
    },
  };
}
