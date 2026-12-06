/**
 * Pure Domain Rules: Statutory Indian GST Rate Schedule by Effective Date
 *
 * Effective 22 September 2025 (GST rate rationalisation):
 * - Valid slabs: 0%, 0.25%, 1.5%, 3%, 5%, 18%, 40%
 *
 * Prior to 22 September 2025:
 * - Valid slabs: 0%, 0.25%, 1.5%, 3%, 5%, 12%, 18%, 28%
 *
 * Note: Statutory GST rate classification depends on HSN/SAC notifications;
 * confirm rates with your accountant.
 */
import { Clock } from './clock';
import { invoiceView } from './derived';
import { Customer, InventoryItem, Invoice, InvoiceLine, SalesOrder } from '../types';

export const GST_RATE_EFFECTIVE_DATE = '2025-09-22';

export const PRE_REFORM_GST_RATES: readonly number[] = [0, 0.25, 1.5, 3, 5, 12, 18, 28];
export const POST_REFORM_GST_RATES: readonly number[] = [0, 0.25, 1.5, 3, 5, 18, 40];

export const GST_ACCOUNTANT_CONFIRMATION_NOTE =
  'Statutory GST slabs depend on HSN/SAC classification and notifications; confirm rates with your accountant.';

function toIsoDateKey(date?: Date | string): string {
  if (!date) return Clock.getCurrentDateString();
  if (typeof date === 'string') {
    const trimmed = date.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    return Clock.formatDate(trimmed) || Clock.getCurrentDateString();
  }
  return Clock.formatDate(date) || Clock.getCurrentDateString();
}

/**
 * Returns the valid statutory GST rates for the given effective date
 * (defaults to Clock's current date).
 */
export function getValidGstRatesForDate(date?: Date | string): number[] {
  const isoDate = toIsoDateKey(date);
  return isoDate >= GST_RATE_EFFECTIVE_DATE
    ? [...POST_REFORM_GST_RATES]
    : [...PRE_REFORM_GST_RATES];
}

/**
 * Returns the valid statutory GST rates for Clock's today.
 */
export function getCurrentValidGstRates(): number[] {
  return getValidGstRatesForDate(Clock.getCurrentDateString());
}

/**
 * Checks whether a numeric GST rate is valid on the specified date
 * (defaults to Clock's current date).
 */
export function isValidGstRateForDate(rate: number, date?: Date | string): boolean {
  if (typeof rate !== 'number' || Number.isNaN(rate)) return false;
  return getValidGstRatesForDate(date).includes(rate);
}

/**
 * Returns true if an item carries a numeric GST rate that is no longer valid
 * on the specified date (defaults to Clock's today) — e.g. legacy 12% or 28%
 * rates on or after 22 Sep 2025.
 */
export function isOutdatedGstRate(rate: number | undefined, date?: Date | string): boolean {
  if (rate === undefined || rate === null || Number.isNaN(rate)) return false;
  return !isValidGstRateForDate(rate, date);
}

/**
 * Human-readable dropdown label for a GST rate slab.
 */
export function getGstRateLabel(rate: number): string {
  switch (rate) {
    case 0:
      return '0% (Nil / Exempt)';
    case 0.25:
      return '0.25% (Rough Diamonds / Precious Stones)';
    case 1.5:
      return '1.5% (Cut & Polished Diamonds)';
    case 3:
      return '3% (Gold / Jewellery / Precious Metals)';
    case 5:
      return '5% (Essential / Fabric / Raw Materials)';
    case 12:
      return '12% (Pre-reform Slab)';
    case 18:
      return '18% (Standard Goods & Services)';
    case 28:
      return '28% (Pre-reform Luxury / Demerit Slab)';
    case 40:
      return '40% (Luxury / Demerit Goods)';
    default:
      return `${rate}%`;
  }
}

/**
 * Dropdown options for the GST rate selector valid on the given date
 * (defaults to Clock's today).
 */
export function getGstRateDropdownOptions(
  date?: Date | string
): Array<{ value: number; label: string }> {
  return getValidGstRatesForDate(date).map(rate => ({
    value: rate,
    label: getGstRateLabel(rate)
  }));
}

/**
 * Validates that every invoice line's GST rate is valid on the invoice date.
 */
export function validateInvoiceLineRates(
  lines: Array<{ gstRate: number; itemId?: string; itemName?: string }>,
  invoiceDate: string
): { valid: boolean; invalidRates: number[]; errors: string[] } {
  const validRates = getValidGstRatesForDate(invoiceDate);
  const invalidRates: number[] = [];
  const errors: string[] = [];

  for (const line of lines) {
    if (!validRates.includes(line.gstRate)) {
      if (!invalidRates.includes(line.gstRate)) {
        invalidRates.push(line.gstRate);
      }
      const label = line.itemName || line.itemId || 'Line item';
      errors.push(
        `${label}: GST rate ${line.gstRate}% is not valid on invoice date ${toIsoDateKey(invoiceDate)} (valid rates: ${validRates.join('%, ')}%).`
      );
    }
  }

  return {
    valid: errors.length === 0,
    invalidRates,
    errors
  };
}

export interface Gstr1SlabBreakdownRow {
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax: number;
  count: number;
}

/**
 * Resolves effective tax lines for a sales invoice without recalculating
 * stored historical invoice lines.
 */
export function getInvoiceEffectiveLines(
  invoice: Invoice,
  salesOrder: SalesOrder | undefined,
  inventoryMap: Map<string, InventoryItem>,
  isIntraState: boolean
): InvoiceLine[] {
  if (invoice.lines && invoice.lines.length > 0) {
    return invoice.lines;
  }

  if (!salesOrder) {
    const taxableAmount = invoice.taxableAmount ?? invoice.totalAmount;
    const cgst = invoice.cgst ?? 0;
    const sgst = invoice.sgst ?? 0;
    const igst = invoice.igst ?? 0;
    const totalTax = cgst + sgst + igst;
    const inferredRate = taxableAmount > 0 ? Math.round((totalTax / taxableAmount) * 10000) / 100 : 0;
    return [
      {
        itemId: invoice.orderId,
        quantity: 1,
        unitPrice: taxableAmount,
        taxableAmount,
        gstRate: inferredRate,
        cgst,
        sgst,
        igst,
        lineTotal: taxableAmount + totalTax
      }
    ];
  }

  return salesOrder.items.map(item => {
    const invItem = inventoryMap.get(item.itemId);
    const rate = invItem?.gstRate ?? 18;
    const taxableAmount = item.quantity * item.rate;
    const lineTax = (taxableAmount * rate) / 100;
    const cgst = isIntraState ? lineTax / 2 : 0;
    const sgst = isIntraState ? lineTax / 2 : 0;
    const igst = isIntraState ? 0 : lineTax;
    return {
      itemId: item.itemId,
      itemName: invItem?.name,
      hsnCode: invItem?.hsnCode,
      uqc: invItem?.uqc || invItem?.unit,
      quantity: item.quantity,
      unitPrice: item.rate,
      taxableAmount,
      gstRate: rate,
      cgst,
      sgst,
      igst,
      lineTotal: taxableAmount + lineTax
    };
  });
}

/**
 * Builds GSTR-1 tax slab breakdown dynamically from the rates actually present
 * on sales invoices (never assuming a hardcoded slab list).
 */
export function buildGstr1SlabBreakdown(
  invoices: Invoice[],
  salesOrders: SalesOrder[],
  inventory: InventoryItem[],
  customers: Customer[] = [],
  homeState: string = 'Maharashtra'
): Gstr1SlabBreakdownRow[] {
  const orderMap = new Map(salesOrders.map(so => [so.id, so]));
  const customerMap = new Map(customers.map(c => [c.id, c]));
  const inventoryMap = new Map(inventory.map(i => [i.id, i]));
  const slabs = new Map<number, Gstr1SlabBreakdownRow>();

  for (const inv of invoices) {
    if (inv.orderType !== 'sales' || invoiceView(inv, [], Clock.getCurrentDate()).status === 'void') continue;
    const order = orderMap.get(inv.orderId);
    const customer = order ? customerMap.get(order.customerId) : undefined;
    const customerState = customer?.state || homeState;
    const isIntraState = customerState.trim().toLowerCase() === homeState.trim().toLowerCase();

    const lines = getInvoiceEffectiveLines(inv, order, inventoryMap, isIntraState);
    for (const line of lines) {
      const existing = slabs.get(line.gstRate) || {
        rate: line.gstRate,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        tax: 0,
        count: 0
      };
      const lineTax = line.cgst + line.sgst + line.igst;
      existing.taxable += line.taxableAmount;
      existing.cgst += line.cgst;
      existing.sgst += line.sgst;
      existing.igst += line.igst;
      existing.tax += lineTax;
      existing.count += 1;
      slabs.set(line.gstRate, existing);
    }
  }

  return Array.from(slabs.values()).sort((a, b) => a.rate - b.rate);
}

export interface Gstr1HsnSummaryRow {
  hsnCode: string;
  description: string;
  uqc: string;
  totalQty: number;
  totalValue: number;
  taxableValue: number;
  rate: number;
  igst: number;
  cgst: number;
  sgst: number;
}

/**
 * Builds GSTR-1 Table 12 HSN summary from stored invoice lines (and order fallback),
 * grouping by HSN + GST rate so multi-rate documents are accurately represented.
 */
export function buildGstr1HsnSummary(
  invoices: Invoice[],
  salesOrders: SalesOrder[],
  inventory: InventoryItem[],
  customers: Customer[] = [],
  homeState: string = 'Maharashtra'
): Gstr1HsnSummaryRow[] {
  const orderMap = new Map(salesOrders.map(so => [so.id, so]));
  const customerMap = new Map(customers.map(c => [c.id, c]));
  const inventoryMap = new Map(inventory.map(i => [i.id, i]));
  const map = new Map<string, Gstr1HsnSummaryRow>();

  for (const inv of invoices) {
    if (inv.orderType !== 'sales' || invoiceView(inv, [], Clock.getCurrentDate()).status === 'void') continue;
    const order = orderMap.get(inv.orderId);
    const customer = order ? customerMap.get(order.customerId) : undefined;
    const customerState = customer?.state || homeState;
    const isIntraState = customerState.trim().toLowerCase() === homeState.trim().toLowerCase();

    const lines = getInvoiceEffectiveLines(inv, order, inventoryMap, isIntraState);
    for (const line of lines) {
      const invItem = inventoryMap.get(line.itemId);
      const hsn = line.hsnCode || invItem?.hsnCode || '9987';
      const key = `${hsn}::${line.gstRate}`;
      const current = map.get(key) || {
        hsnCode: hsn,
        description: line.itemName || invItem?.name || 'Goods',
        uqc: line.uqc || invItem?.uqc || invItem?.unit || 'PCS',
        totalQty: 0,
        totalValue: 0,
        taxableValue: 0,
        rate: line.gstRate,
        igst: 0,
        cgst: 0,
        sgst: 0
      };

      current.totalQty += line.quantity;
      current.taxableValue += line.taxableAmount;
      current.totalValue += line.lineTotal;
      current.cgst += line.cgst;
      current.sgst += line.sgst;
      current.igst += line.igst;
      map.set(key, current);
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.hsnCode.localeCompare(b.hsnCode) || a.rate - b.rate
  );
}

/**
 * Returns the distinct non-zero GST rates currently active on Clock's today
 * combined with any non-zero rates already present on stored documents,
 * used for Tally GST tax ledger mappings.
 */
export function getActiveTallyGstRates(
  invoices: Invoice[],
  inventory: InventoryItem[],
  date?: Date | string
): number[] {
  const rateSet = new Set<number>();

  for (const r of getValidGstRatesForDate(date)) {
    if (r > 0) rateSet.add(r);
  }
  for (const inv of invoices) {
    if (inv.lines) {
      for (const line of inv.lines) {
        if (line.gstRate > 0) rateSet.add(line.gstRate);
      }
    }
  }
  for (const item of inventory) {
    if (item.gstRate !== undefined && item.gstRate > 0) {
      rateSet.add(item.gstRate);
    }
  }

  return Array.from(rateSet).sort((a, b) => a - b);
}
