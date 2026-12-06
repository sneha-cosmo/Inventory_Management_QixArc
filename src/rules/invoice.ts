/**
 * Pure Domain Rules: Invoice Numbering Validation and Status Lifecycle
 */
import { Clock } from './clock';
import { validateInvoiceLineRates } from './gstRates';
import { Customer, InventoryItem, Invoice, InvoiceLine, SalesOrder } from '../types';

export type InvoiceLifecycleStatus = 'draft' | 'unpaid' | 'partial' | 'paid' | 'overdue' | 'void';

/**
 * Validates invoice numbering format:
 * - Maximum 16 characters
 * - Letters, digits, "/" and "-" only
 */
export const INVOICE_NUMBER_REGEX = /^[A-Za-z0-9/-]{1,16}$/;

export function validateInvoiceNumber(invNumber: string): { valid: boolean; error?: string } {
  if (!invNumber || typeof invNumber !== 'string') {
    return { valid: false, error: 'Invoice number is required.' };
  }

  const trimmed = invNumber.trim();
  if (trimmed.length > 16) {
    return { valid: false, error: `Invoice number must not exceed 16 characters (current: ${trimmed.length}).` };
  }

  if (!INVOICE_NUMBER_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Invoice number can only contain alphanumeric characters, "/" and "-".'
    };
  }

  return { valid: true };
}

/**
 * Computes dynamic invoice status following payments and due date:
 * - Paid: paidAmount >= totalAmount
 * - Overdue: dueDate is in the past and unpaid balance remains
 * - Partial: paidAmount > 0 but less than totalAmount (and dueDate not passed)
 * - Unpaid: no payments recorded and dueDate not passed
 * Preserves 'draft' and 'void' when explicitly set.
 */
export function computeInvoiceStatus(
  totalAmount: number,
  paidAmount: number,
  dueDateStr: string,
  currentStatus?: InvoiceLifecycleStatus,
  baseDate?: Date
): InvoiceLifecycleStatus {
  if (currentStatus === 'void') return 'void';
  if (currentStatus === 'draft' && paidAmount <= 0) return 'draft';

  const total = Number(totalAmount) || 0;
  const paid = Math.max(0, Number(paidAmount) || 0);

  if (paid >= total && total > 0) {
    return 'paid';
  }

  // Check if past due date using central Clock
  const daysDiff = Clock.diffInDays(dueDateStr, baseDate);
  const isPastDue = daysDiff < 0;

  if (isPastDue) {
    return 'overdue';
  }

  if (paid > 0) {
    return 'partial';
  }

  return 'unpaid';
}

export interface CreateInvoiceInput {
  id: string;
  salesOrder: SalesOrder;
  customer?: Customer;
  inventory: InventoryItem[];
  invoiceDate?: string;
  dueDate?: string;
  homeState?: string;
  lineGstRateOverrides?: Record<string, number>;
}

export interface CreateInvoiceResult {
  valid: boolean;
  invoice?: Invoice;
  invalidRates?: number[];
  errors?: string[];
}

/**
 * Creates a sales invoice capturing each line's GST rate at creation time
 * and validating every line rate against the statutory schedule for the invoice date.
 * Old invoices keep their stored rates and are never recalculated.
 */
export function createInvoiceFromSalesOrder(input: CreateInvoiceInput): CreateInvoiceResult {
  const {
    id,
    salesOrder,
    customer,
    inventory,
    invoiceDate = salesOrder.date,
    dueDate = Clock.offsetDaysString(14, invoiceDate),
    homeState = 'Maharashtra',
    lineGstRateOverrides
  } = input;

  const isIntraState =
    !customer ||
    !customer.state ||
    customer.state.trim().toLowerCase() === homeState.trim().toLowerCase();

  const inventoryMap = new Map(inventory.map(item => [item.id, item]));

  const draftLines: InvoiceLine[] = salesOrder.items.map(item => {
    const invItem = inventoryMap.get(item.itemId);
    const gstRate =
      lineGstRateOverrides && item.itemId in lineGstRateOverrides
        ? lineGstRateOverrides[item.itemId]
        : (invItem?.gstRate ?? 18);
    const taxableAmount = item.quantity * item.rate;
    const totalLineTax = (taxableAmount * gstRate) / 100;
    const cgst = isIntraState ? totalLineTax / 2 : 0;
    const sgst = isIntraState ? totalLineTax / 2 : 0;
    const igst = isIntraState ? 0 : totalLineTax;

    return {
      itemId: item.itemId,
      itemName: invItem?.name,
      hsnCode: invItem?.hsnCode,
      uqc: invItem?.uqc || invItem?.unit,
      quantity: item.quantity,
      unitPrice: item.rate,
      taxableAmount,
      gstRate,
      cgst,
      sgst,
      igst,
      lineTotal: taxableAmount + totalLineTax
    };
  });

  const rateCheck = validateInvoiceLineRates(draftLines, invoiceDate);
  if (!rateCheck.valid) {
    return {
      valid: false,
      invalidRates: rateCheck.invalidRates,
      errors: rateCheck.errors
    };
  }

  const taxableAmount = draftLines.reduce((sum, l) => sum + l.taxableAmount, 0);
  const cgst = draftLines.reduce((sum, l) => sum + l.cgst, 0);
  const sgst = draftLines.reduce((sum, l) => sum + l.sgst, 0);
  const igst = draftLines.reduce((sum, l) => sum + l.igst, 0);
  const totalAmount = taxableAmount + cgst + sgst + igst;

  return {
    valid: true,
    invoice: {
      id,
      orderId: salesOrder.id,
      orderType: 'sales',
      date: invoiceDate,
      dueDate,
      totalAmount,
      paidAmount: 0,
      status: 'unpaid',
      taxableAmount,
      cgst,
      sgst,
      igst,
      irnGenerated: false,
      lines: draftLines
    }
  };
}

