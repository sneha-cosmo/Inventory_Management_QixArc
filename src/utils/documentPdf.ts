/**
 * Text-and-table A4 PDF export for InvPredict documents:
 *   1. Sales Invoice (with SIMULATED IRN panel text)
 *   2. Delivery Challan (Rule 55)
 *   3. Sandbox E-Way Bill (Form GST EWB-01 Layout)
 *   4. Customer Statement & Receivables Aging
 *
 * Uses lazy-loaded jsPDF + jspdf-autotable via dynamic import() so the main
 * application bundle does not grow. All currency values use ASCII "Rs " since
 * standard jsPDF Helvetica fonts do not include the rupee glyph.
 */

import type { jsPDF as JsPdfInstance } from 'jspdf';
import type { UserOptions as AutoTableOptions } from 'jspdf-autotable';
import {
  Customer,
  DeliveryChallan,
  EwayBill,
  InventoryItem,
  Invoice,
  Payment,
  SalesOrder,
  Warehouse
} from '../types';
import { Clock } from '../rules/clock';
import { invoiceView, summarizeCustomerAging } from '../rules/derived';
import { DEFAULT_TAX_SETTINGS, TaxSettings } from '../rules/tax';

export const PDF_COMPLIANCE_FOOTER =
  'SIMULATED | SANDBOX - not NIC signed - not certified for filing';

/**
 * Formats a numeric rupee amount using ASCII "Rs " (standard jsPDF fonts have no rupee glyph).
 */
export function formatPdfRs(amount: number, decimals = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  return `Rs ${formatted}`;
}

/**
 * Normalizes text so standard jsPDF Helvetica fonts never emit missing-glyph artifacts.
 */
export function sanitizePdfText(value: string | undefined | null): string {
  if (!value) return '';
  return String(value)
    .replace(/₹/g, 'Rs ')
    .replace(/[—–]/g, '-')
    .replace(/→/g, '->')
    .replace(/[•]/g, '*')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function sanitizeFileSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Document';
}

/* -------------------------------------------------------------------------- */
/* 1. INVOICE PDF DATA BUILDER                                                */
/* -------------------------------------------------------------------------- */

export interface InvoicePdfLineRow {
  description: string;
  sku: string;
  hsnCode: string;
  gstRateText: string;
  quantityText: string;
  unitPriceText: string;
  taxableAmountText: string;
  taxableAmount: number;
}

export interface InvoicePdfData {
  fileName: string;
  documentTitle: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  orderId: string;
  placeOfSupply: string;
  statusLabel: string;
  partialPaidText?: string;
  company: {
    legalName: string;
    gstin: string;
    stateName: string;
    stateCode: string;
    address: string;
    pin?: string;
  };
  billTo: {
    name: string;
    address: string;
    email: string;
    contact: string;
    gstinLabel: string;
    state: string;
  };
  items: InvoicePdfLineRow[];
  taxBreakup: {
    taxableAmount: number;
    taxableAmountText: string;
    cgst: number;
    cgstText: string;
    sgst: number;
    sgstText: string;
    igst: number;
    igstText: string;
    totalTax: number;
    totalTaxText: string;
  };
  totals: {
    grandTotal: number;
    grandTotalText: string;
    paidAmount: number;
    paidAmountText: string;
    balanceDue: number;
    balanceDueText: string;
  };
  irnPanel: {
    generated: boolean;
    heading: string;
    irn?: string;
    ackNumber?: string;
    ackDate?: string;
    notice: string;
  };
  footerText: string;
}

export interface BuildInvoicePdfParams {
  invoice: Invoice;
  order: SalesOrder;
  customer?: Customer;
  inventory: InventoryItem[];
  payments?: Payment[];
  warehouses?: Warehouse[];
  taxSettings?: TaxSettings;
  now?: Date;
}

export function buildInvoicePdfData(params: BuildInvoicePdfParams): InvoicePdfData {
  const {
    invoice,
    order,
    customer,
    inventory,
    payments = [],
    warehouses,
    taxSettings = DEFAULT_TAX_SETTINGS,
    now
  } = params;

  const effectiveNow = now ?? Clock.getCurrentDate();
  const invView = invoiceView(invoice, payments, effectiveNow);
  const sellerWarehouse = warehouses?.[0];
  const sellerLegalName = sanitizePdfText(sellerWarehouse?.legalName || sellerWarehouse?.name || 'InvPredict');
  const sellerGstin = sanitizePdfText(sellerWarehouse?.gstin || 'GSTIN not configured');
  const sellerStateName = sanitizePdfText(sellerWarehouse?.state || taxSettings.homeStateName || 'Maharashtra');
  const sellerStateCode = sanitizePdfText(sellerWarehouse?.stateCode || taxSettings.homeStateCode || '27');
  const sellerAddress = sanitizePdfText(
    sellerWarehouse?.addressLines?.join(', ') || sellerWarehouse?.location || 'Address not configured'
  );

  const customerState = sanitizePdfText(customer?.state || sellerStateName);
  const taxableAmount =
    invoice.taxableAmount ?? order.items.reduce((sum, item) => sum + item.quantity * item.rate, 0);
  const isIntraState = customerState.toLowerCase() === sellerStateName.toLowerCase();
  const cgst = invoice.cgst ?? (isIntraState ? (invoice.totalAmount - taxableAmount) / 2 : 0);
  const sgst = invoice.sgst ?? (isIntraState ? (invoice.totalAmount - taxableAmount) / 2 : 0);
  const igst = invoice.igst ?? (!isIntraState ? invoice.totalAmount - taxableAmount : 0);
  const totalTax = cgst + sgst + igst;

  const items: InvoicePdfLineRow[] =
    invoice.lines && invoice.lines.length > 0
      ? invoice.lines.map(line => {
          const invItem = inventory.find(i => i.id === line.itemId);
          return {
            description: sanitizePdfText(line.itemName || invItem?.name || 'Unknown Item'),
            sku: sanitizePdfText(invItem?.sku || 'N/A'),
            hsnCode: sanitizePdfText(line.hsnCode || invItem?.hsnCode || '9987'),
            gstRateText: `${line.gstRate}%`,
            quantityText: sanitizePdfText(`${line.quantity} ${line.uqc || invItem?.unit || 'NOS'}`),
            unitPriceText: formatPdfRs(line.unitPrice),
            taxableAmountText: formatPdfRs(line.taxableAmount),
            taxableAmount: line.taxableAmount
          };
        })
      : order.items.map(item => {
          const invItem = inventory.find(i => i.id === item.itemId);
          const lineTaxable = item.quantity * item.rate;
          return {
            description: sanitizePdfText(invItem?.name || 'Unknown Item'),
            sku: sanitizePdfText(invItem?.sku || 'N/A'),
            hsnCode: sanitizePdfText(invItem?.hsnCode || '9987'),
            gstRateText: `${invItem?.gstRate ?? 18}%`,
            quantityText: sanitizePdfText(`${item.quantity} ${invItem?.unit || 'NOS'}`),
            unitPriceText: formatPdfRs(item.rate),
            taxableAmountText: formatPdfRs(lineTaxable),
            taxableAmount: lineTaxable
          };
        });

  const statusLabel =
    invView.status === 'overdue'
      ? `OVERDUE (${invView.daysOverdue}d)`
      : invView.status.toUpperCase();

  const partialPaidText = invView.partiallyPaid
    ? `Partial: ${formatPdfRs(invView.paidAmount)} paid`
    : undefined;

  const irnPanel = invoice.irnGenerated
    ? {
        generated: true,
        heading: 'SIMULATED E-INVOICE IRN PREVIEW (NOT NIC SIGNED)',
        irn: sanitizePdfText(invoice.irn || 'N/A'),
        ackNumber: sanitizePdfText(invoice.ackNumber || 'N/A'),
        ackDate: sanitizePdfText(invoice.ackDate || 'N/A'),
        notice:
          'SIMULATED local deterministic SHA-256 preview - NOT submitted to or cryptographically signed by the NIC IRP. SANDBOX document, not certified for filing.'
      }
    : {
        generated: false,
        heading: 'SIMULATED E-INVOICE IRN: NOT GENERATED',
        notice:
          'Draft invoice preview (SIMULATED / SANDBOX - not NIC signed - not certified for filing).'
      };

  return {
    fileName: `Invoice_${sanitizeFileSegment(invoice.id)}.pdf`,
    documentTitle: 'TAX INVOICE (DRAFT)',
    invoiceNumber: sanitizePdfText(invoice.id),
    invoiceDate: sanitizePdfText(invoice.date),
    dueDate: sanitizePdfText(invoice.dueDate),
    orderId: sanitizePdfText(invoice.orderId),
    placeOfSupply: customerState,
    statusLabel,
    partialPaidText,
    company: {
      legalName: sellerLegalName,
      gstin: sellerGstin,
      stateName: sellerStateName,
      stateCode: sellerStateCode,
      address: sellerAddress,
      pin: sellerWarehouse?.pin ? sanitizePdfText(sellerWarehouse.pin) : undefined
    },
    billTo: {
      name: sanitizePdfText(customer?.name || order.customerName),
      address: sanitizePdfText(customer?.address || 'No address provided'),
      email: sanitizePdfText(customer?.email || 'N/A'),
      contact: sanitizePdfText(customer?.contact || 'N/A'),
      gstinLabel: customer?.gstin
        ? `GSTIN: ${sanitizePdfText(customer.gstin)} (${customerState})`
        : 'Unregistered Consumer (B2C)',
      state: customerState
    },
    items,
    taxBreakup: {
      taxableAmount,
      taxableAmountText: formatPdfRs(taxableAmount),
      cgst,
      cgstText: formatPdfRs(cgst),
      sgst,
      sgstText: formatPdfRs(sgst),
      igst,
      igstText: formatPdfRs(igst),
      totalTax,
      totalTaxText: formatPdfRs(totalTax)
    },
    totals: {
      grandTotal: invoice.totalAmount,
      grandTotalText: formatPdfRs(invoice.totalAmount),
      paidAmount: invView.paidAmount,
      paidAmountText: formatPdfRs(invView.paidAmount),
      balanceDue: invView.balance,
      balanceDueText: formatPdfRs(invView.balance)
    },
    irnPanel,
    footerText: PDF_COMPLIANCE_FOOTER
  };
}

/* -------------------------------------------------------------------------- */
/* 2. DELIVERY CHALLAN PDF DATA BUILDER                                       */
/* -------------------------------------------------------------------------- */

export interface DeliveryChallanPdfData {
  fileName: string;
  documentTitle: string;
  challanNumber: string;
  challanDate: string;
  reasonForTransportation: string;
  distinctPersonsWarning?: string;
  consignor: {
    legalName: string;
    address: string;
    gstin: string;
    stateCode: string;
  };
  consignee: {
    legalName: string;
    address: string;
    gstin: string;
    stateCode: string;
  };
  items: Array<{
    itemName: string;
    hsnCode: string;
    quantityText: string;
    declaredValueText: string;
    taxPayableText: string;
  }>;
  ewayBillRef?: {
    ewbNo: string;
    validUntil: string;
  };
  signatoryLabel: string;
  footerText: string;
}

export function buildDeliveryChallanPdfData(
  challan: DeliveryChallan,
  ewayBill?: EwayBill | null
): DeliveryChallanPdfData {
  return {
    fileName: `Delivery_Challan_${sanitizeFileSegment(challan.challanNumber)}.pdf`,
    documentTitle: 'DELIVERY CHALLAN (Rule 55 of CGST Rules, 2017)',
    challanNumber: sanitizePdfText(challan.challanNumber),
    challanDate: sanitizePdfText(challan.challanDate),
    reasonForTransportation: sanitizePdfText(challan.reasonForTransportation),
    distinctPersonsWarning: !challan.isSameGstin
      ? sanitizePdfText(
          challan.distinctPersonsNotice ||
            'Different GSTIN branches constitute Distinct Persons under Section 25(4) of CGST Act. Tax Invoice required. Accountant to confirm.'
        )
      : undefined,
    consignor: {
      legalName: sanitizePdfText(challan.fromLegalName),
      address: sanitizePdfText(`${challan.fromAddress} - ${challan.fromPin}`),
      gstin: sanitizePdfText(challan.fromGstin || 'Unregistered'),
      stateCode: sanitizePdfText(challan.fromStateCode)
    },
    consignee: {
      legalName: sanitizePdfText(challan.toLegalName),
      address: sanitizePdfText(`${challan.toAddress} - ${challan.toPin}`),
      gstin: sanitizePdfText(challan.toGstin || 'Unregistered'),
      stateCode: sanitizePdfText(challan.toStateCode)
    },
    items: [
      {
        itemName: sanitizePdfText(challan.itemName),
        hsnCode: sanitizePdfText(challan.hsnCode),
        quantityText: sanitizePdfText(`${challan.quantity} ${challan.unit}`),
        declaredValueText: formatPdfRs(challan.declaredValue),
        taxPayableText: challan.isSameGstin ? 'Rs 0.00 (No Sale)' : 'Subject to Tax Inv'
      }
    ],
    ewayBillRef: ewayBill
      ? {
          ewbNo: sanitizePdfText(ewayBill.ewbNo),
          validUntil: sanitizePdfText(
            `${Clock.formatDisplayDateTime(ewayBill.validUpto)} (${Clock.getBusinessTimezone()})`
          )
        }
      : undefined,
    signatoryLabel: `For ${sanitizePdfText(challan.fromLegalName)}`,
    footerText: PDF_COMPLIANCE_FOOTER
  };
}

/* -------------------------------------------------------------------------- */
/* 3. SANDBOX E-WAY BILL PDF DATA BUILDER                                     */
/* -------------------------------------------------------------------------- */

export interface EwayBillPdfData {
  fileName: string;
  bannerText: string;
  documentTitle: string;
  ewbNo: string;
  ewbDateText: string;
  status: string;
  supplier: {
    gstin: string;
    tradeName: string;
    address: string;
  };
  recipient: {
    gstin: string;
    tradeName: string;
    address: string;
  };
  documentNoAndDate: string;
  documentType: string;
  consignmentValueText: string;
  items: Array<{
    productName: string;
    hsnCode: string;
    quantityText: string;
    taxableAmountText: string;
  }>;
  partB: {
    transMode: string;
    vehicleNumber: string;
    approxDistanceText: string;
    transporterText: string;
    validUntilText: string;
  };
  footerText: string;
}

export function buildEwayBillPdfData(ewayBill: EwayBill): EwayBillPdfData {
  const docTypeLabel =
    ewayBill.docType === 'INV'
      ? 'Tax Invoice'
      : ewayBill.docType === 'CHL'
        ? 'Delivery Challan'
        : 'Bill of Supply';

  return {
    fileName: `Sandbox_EWayBill_${sanitizeFileSegment(ewayBill.ewbNo)}.pdf`,
    bannerText: 'SANDBOX - NOT A REAL E-WAY BILL (SIMULATED / NOT NIC SIGNED)',
    documentTitle: 'SANDBOX E-WAY BILL PREVIEW (FORM GST EWB-01 LAYOUT)',
    ewbNo: sanitizePdfText(ewayBill.ewbNo),
    ewbDateText: sanitizePdfText(Clock.formatDisplayDate(ewayBill.ewbDate)),
    status: sanitizePdfText(ewayBill.status.toUpperCase()),
    supplier: {
      gstin: sanitizePdfText(ewayBill.fromGstin),
      tradeName: sanitizePdfText(ewayBill.fromTrdName),
      address: sanitizePdfText(ewayBill.fromAddr1)
    },
    recipient: {
      gstin: sanitizePdfText(ewayBill.toGstin),
      tradeName: sanitizePdfText(ewayBill.toTrdName),
      address: sanitizePdfText(ewayBill.toAddr1)
    },
    documentNoAndDate: sanitizePdfText(`${ewayBill.docNo} (${ewayBill.docDate})`),
    documentType: docTypeLabel,
    consignmentValueText: formatPdfRs(ewayBill.totalValue),
    items: ewayBill.items.map(it => ({
      productName: sanitizePdfText(it.productName),
      hsnCode: sanitizePdfText(it.hsnCode),
      quantityText: sanitizePdfText(`${it.quantity} ${it.qtyUnit}`),
      taxableAmountText: formatPdfRs(it.taxableAmount)
    })),
    partB: {
      transMode: sanitizePdfText(ewayBill.transMode),
      vehicleNumber: sanitizePdfText(ewayBill.vehicleNumber || 'Unassigned'),
      approxDistanceText: `${ewayBill.approxDistanceKm} KM`,
      transporterText: sanitizePdfText(
        `${ewayBill.transporterName || 'Self Transport'}${ewayBill.transporterId ? ` (${ewayBill.transporterId})` : ''}`
      ),
      validUntilText: sanitizePdfText(
        `${Clock.formatDisplayDateTime(ewayBill.validUpto)} (${Clock.getBusinessTimezone()})`
      )
    },
    footerText: PDF_COMPLIANCE_FOOTER
  };
}

/* -------------------------------------------------------------------------- */
/* 4. CUSTOMER STATEMENT PDF DATA BUILDER                                     */
/* -------------------------------------------------------------------------- */

export interface CustomerStatementPdfData {
  fileName: string;
  documentTitle: string;
  generatedAtText: string;
  customer: {
    name: string;
    email: string;
    contact: string;
    gstin: string;
    state: string;
    address: string;
  };
  metrics: {
    totalOrderedText: string;
    totalInvoicedText: string;
    totalPaidText: string;
    balanceDueText: string;
    overdueCount: number;
  };
  agingRows: Array<{
    bucketLabel: string;
    count: number;
    amountText: string;
  }>;
  invoiceRows: Array<{
    invoiceId: string;
    date: string;
    dueDate: string;
    totalText: string;
    paidText: string;
    balanceText: string;
    statusText: string;
  }>;
  ledgerRows: Array<{
    date: string;
    type: string;
    refId: string;
    description: string;
    amountText: string;
  }>;
  footerText: string;
}

export interface BuildCustomerStatementPdfParams {
  customer: Customer;
  invoices: Invoice[];
  payments: Payment[];
  salesOrders: SalesOrder[];
  now?: Date;
}

export function buildCustomerStatementPdfData(
  params: BuildCustomerStatementPdfParams
): CustomerStatementPdfData {
  const { customer, invoices, payments, salesOrders, now } = params;
  const effectiveNow = now ?? Clock.getCurrentDate();
  const dateSlug = Clock.formatDate(effectiveNow);

  const customerOrders = salesOrders.filter(so => so.customerId === customer.id);
  const customerInvoices = invoices.filter(inv => {
    const order = salesOrders.find(so => so.id === inv.orderId);
    return order?.customerId === customer.id && inv.orderType === 'sales';
  });
  const customerPayments = payments.filter(pay => {
    const inv = invoices.find(i => i.id === pay.invoiceId);
    if (!inv) return false;
    const order = salesOrders.find(so => so.id === inv.orderId);
    return order?.customerId === customer.id;
  });

  const derived = customerInvoices.map(inv => ({
    inv,
    view: invoiceView(inv, payments, effectiveNow)
  }));

  const totalOrdered = customerOrders.reduce((s, o) => s + o.totalAmount, 0);
  const totalInvoiced = customerInvoices.reduce((s, inv) => s + inv.totalAmount, 0);
  const totalPaid = derived.reduce((s, d) => s + d.view.paidAmount, 0);
  const balanceDue = derived.reduce((s, d) => s + d.view.balance, 0);
  const aging = summarizeCustomerAging(customerInvoices, payments, effectiveNow);

  const agingBuckets: Array<keyof typeof aging.buckets> = ['Current', '1-30', '31-60', '61-90', '90+'];
  const agingRows = agingBuckets.map(key => ({
    bucketLabel: key === 'Current' ? 'Current' : `${key} days`,
    count: aging.buckets[key].count,
    amountText: formatPdfRs(aging.buckets[key].amount)
  }));

  const invoiceRows = derived.map(({ inv, view }) => ({
    invoiceId: sanitizePdfText(inv.id),
    date: sanitizePdfText(inv.date),
    dueDate: sanitizePdfText(inv.dueDate),
    totalText: formatPdfRs(inv.totalAmount),
    paidText: formatPdfRs(view.paidAmount),
    balanceText: formatPdfRs(view.balance),
    statusText:
      view.status === 'overdue'
        ? `OVERDUE (${view.daysOverdue}d)${view.partiallyPaid ? ' / PARTIAL' : ''}`
        : view.status.toUpperCase()
  }));

  const ledgerRows: CustomerStatementPdfData['ledgerRows'] = [];
  customerOrders.forEach(order => {
    ledgerRows.push({
      date: sanitizePdfText(order.date),
      type: 'ORDER',
      refId: sanitizePdfText(order.id),
      description: `Sales order (${order.items.length} line items)`,
      amountText: formatPdfRs(order.totalAmount)
    });
  });
  derived.forEach(({ inv, view }) => {
    ledgerRows.push({
      date: sanitizePdfText(inv.date),
      type: 'INVOICE',
      refId: sanitizePdfText(inv.id),
      description: `Invoice for ${sanitizePdfText(inv.orderId)} (${view.status.toUpperCase()})`,
      amountText: formatPdfRs(inv.totalAmount)
    });
  });
  customerPayments.forEach(pay => {
    ledgerRows.push({
      date: sanitizePdfText(pay.date),
      type: 'PAYMENT',
      refId: sanitizePdfText(pay.id),
      description: sanitizePdfText(`Cleared against ${pay.invoiceId} via ${pay.method.replace('_', ' ')}`),
      amountText: formatPdfRs(pay.amount)
    });
  });
  ledgerRows.sort((a, b) => b.date.localeCompare(a.date));

  return {
    fileName: `Customer_Statement_${sanitizeFileSegment(customer.name)}_${sanitizeFileSegment(dateSlug)}.pdf`,
    documentTitle: 'CUSTOMER ACCOUNT STATEMENT & RECEIVABLES AGING',
    generatedAtText: sanitizePdfText(
      `${Clock.formatDisplayDateTime(effectiveNow)} (${Clock.getBusinessTimezone()})`
    ),
    customer: {
      name: sanitizePdfText(customer.name),
      email: sanitizePdfText(customer.email || 'N/A'),
      contact: sanitizePdfText(customer.contact || 'N/A'),
      gstin: sanitizePdfText(customer.gstin || 'Unregistered / N/A'),
      state: sanitizePdfText(customer.state || 'N/A'),
      address: sanitizePdfText(customer.address || 'No address provided')
    },
    metrics: {
      totalOrderedText: formatPdfRs(totalOrdered),
      totalInvoicedText: formatPdfRs(totalInvoiced),
      totalPaidText: formatPdfRs(totalPaid),
      balanceDueText: formatPdfRs(balanceDue),
      overdueCount: aging.overdueCount
    },
    agingRows,
    invoiceRows,
    ledgerRows,
    footerText: PDF_COMPLIANCE_FOOTER
  };
}

/* -------------------------------------------------------------------------- */
/* LAZY-LOADED JSPDF + AUTOTABLE RENDERING ENGINE                             */
/* -------------------------------------------------------------------------- */

interface JsPdfWithAutoTable extends JsPdfInstance {
  lastAutoTable?: { finalY?: number };
}

type AutoTableFn = (doc: JsPdfInstance, options: AutoTableOptions) => void;

export async function loadPdfLibs(): Promise<{
  jsPDF: typeof JsPdfInstance;
  autoTable: AutoTableFn;
}> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);
  const autoTable = (autoTableMod.autoTable || autoTableMod.default) as AutoTableFn;
  return { jsPDF, autoTable };
}

function getLastTableY(doc: JsPdfInstance, fallbackY: number): number {
  const maybeY = (doc as JsPdfWithAutoTable).lastAutoTable?.finalY;
  return typeof maybeY === 'number' ? maybeY : fallbackY;
}

function ensureSpace(doc: JsPdfInstance, currentY: number, neededHeight: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (currentY + neededHeight > pageHeight - 20) {
    doc.addPage();
    return 18;
  }
  return currentY;
}

/**
 * Stamps the required SIMULATED / SANDBOX / not NIC signed / not certified for filing
 * notice and page counter on EVERY page of the generated PDF.
 */
function applyComplianceFooterToAllPages(doc: JsPdfInstance, footerText: string): void {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(14, pageHeight - 13, pageWidth - 14, pageHeight - 13);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 53, 15);
    doc.text(footerText, 14, pageHeight - 8);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(`Page ${page} of ${totalPages}`, pageWidth - 14, pageHeight - 8, { align: 'right' });
  }
}

export async function downloadInvoicePdf(params: BuildInvoicePdfParams): Promise<InvoicePdfData> {
  const data = buildInvoicePdfData(params);
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  // Company Header (Left) & Invoice Header (Right)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(30, 27, 75);
  doc.text(data.company.legalName, margin, 18);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(49, 46, 129);
  doc.text(`GSTIN: ${data.company.gstin} (State ${data.company.stateCode})`, margin, 24);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const companyAddr = data.company.pin
    ? `${data.company.address} - PIN ${data.company.pin}`
    : data.company.address;
  const companyAddrLines = doc.splitTextToSize(companyAddr, 105);
  doc.text(companyAddrLines, margin, 29);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(49, 46, 129);
  doc.text('INVOICE', pageWidth - margin, 18, { align: 'right' });

  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(`# ${data.invoiceNumber}`, pageWidth - margin, 24, { align: 'right' });

  doc.setFontSize(8.5);
  doc.setTextColor(data.statusLabel.startsWith('OVERDUE') ? 185 : 30, 28, 28);
  doc.text(`Status: ${data.statusLabel}`, pageWidth - margin, 30, { align: 'right' });
  if (data.partialPaidText) {
    doc.setTextColor(146, 64, 14);
    doc.text(data.partialPaidText, pageWidth - margin, 35, { align: 'right' });
  }

  let y = Math.max(40, 29 + companyAddrLines.length * 4 + 4);
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 5;

  // SIMULATED IRN Panel Text
  const irnBoxLines: string[] = [data.irnPanel.heading];
  if (data.irnPanel.generated) {
    irnBoxLines.push(`Simulated IRN (SHA-256): ${data.irnPanel.irn}`);
    irnBoxLines.push(
      `Sim Ack No: ${data.irnPanel.ackNumber}   |   Timestamp: ${data.irnPanel.ackDate}`
    );
  }
  irnBoxLines.push(data.irnPanel.notice);

  const wrappedIrn = irnBoxLines.flatMap(line => doc.splitTextToSize(line, pageWidth - margin * 2 - 8));
  const irnBoxHeight = wrappedIrn.length * 4 + 6;

  doc.setFillColor(255, 251, 235);
  doc.setDrawColor(251, 191, 36);
  doc.roundedRect(margin, y, pageWidth - margin * 2, irnBoxHeight, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(146, 64, 14);
  doc.text(wrappedIrn[0] || '', margin + 4, y + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  if (wrappedIrn.length > 1) {
    doc.text(wrappedIrn.slice(1), margin + 4, y + 9.5);
  }

  y += irnBoxHeight + 6;

  // Bill To (Left) & Invoice Meta (Right)
  const metaLeftX = margin;
  const metaRightX = pageWidth / 2 + 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('BILL TO', metaLeftX, y);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(data.billTo.name, metaLeftX, y + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const billAddrLines = doc.splitTextToSize(data.billTo.address, 82);
  doc.text(billAddrLines, metaLeftX, y + 10);
  const billAfterAddrY = y + 10 + billAddrLines.length * 4;
  doc.text(`Email: ${data.billTo.email}`, metaLeftX, billAfterAddrY);
  doc.text(`Contact: ${data.billTo.contact}`, metaLeftX, billAfterAddrY + 4);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(49, 46, 129);
  doc.text(data.billTo.gstinLabel, metaLeftX, billAfterAddrY + 8);

  // Invoice Meta box on right
  const metaPairs: Array<[string, string]> = [
    ['Invoice Date', data.invoiceDate],
    ['Due Date', data.dueDate],
    ['Sales Order', data.orderId],
    ['Place of Supply', data.placeOfSupply]
  ];
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(metaRightX, y - 2, pageWidth - margin - metaRightX, 28, 2, 2, 'FD');

  metaPairs.forEach(([label, val], idx) => {
    const rowY = y + 4 + idx * 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(label, metaRightX + 4, rowY);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(val, pageWidth - margin - 4, rowY, { align: 'right' });
  });

  y = Math.max(billAfterAddrY + 13, y + 32);

  // Items Table
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Item Description', 'HSN/SAC', 'Rate', 'Qty', 'Unit Price', 'Taxable Amt']],
    body: data.items.map(item => [
      `${item.description}\nSKU: ${item.sku}`,
      item.hsnCode,
      item.gstRateText,
      item.quantityText,
      item.unitPriceText,
      item.taxableAmountText
    ]),
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'center' },
      3: { halign: 'center' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' }
    }
  });

  y = getLastTableY(doc, y + 30) + 6;
  y = ensureSpace(doc, y, 52);

  // Tax Breakup & Totals Table (right-aligned summary)
  const summaryRows: Array<[string, string]> = [
    ['Taxable Amount', data.taxBreakup.taxableAmountText]
  ];
  if (data.taxBreakup.cgst > 0) summaryRows.push(['Central Tax (CGST)', data.taxBreakup.cgstText]);
  if (data.taxBreakup.sgst > 0) summaryRows.push(['State Tax (SGST)', data.taxBreakup.sgstText]);
  if (data.taxBreakup.igst > 0) summaryRows.push(['Integrated Tax (IGST)', data.taxBreakup.igstText]);
  summaryRows.push(['Total GST Tax', data.taxBreakup.totalTaxText]);
  summaryRows.push(['Grand Total (Inclusive of Tax)', data.totals.grandTotalText]);
  summaryRows.push(['Amount Paid', data.totals.paidAmountText]);
  summaryRows.push(['Balance Due', data.totals.balanceDueText]);

  autoTable(doc, {
    startY: y,
    margin: { left: pageWidth - margin - 88, right: margin, bottom: 20 },
    tableWidth: 88,
    body: summaryRows,
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.2, textColor: [15, 23, 42] },
    columnStyles: {
      0: { fontStyle: 'normal', cellWidth: 52 },
      1: { halign: 'right', fontStyle: 'bold', cellWidth: 36 }
    },
    didParseCell(hook) {
      const label = String(hook.row.raw && Array.isArray(hook.row.raw) ? hook.row.raw[0] : '');
      if (label.startsWith('Grand Total')) {
        hook.cell.styles.fillColor = [238, 242, 255];
        hook.cell.styles.textColor = [49, 46, 129];
        hook.cell.styles.fontStyle = 'bold';
      } else if (label === 'Balance Due' && data.totals.balanceDue > 0) {
        hook.cell.styles.fillColor = [254, 242, 242];
        hook.cell.styles.textColor = [185, 28, 28];
        hook.cell.styles.fontStyle = 'bold';
      } else if (label === 'Amount Paid') {
        hook.cell.styles.fillColor = [236, 253, 245];
        hook.cell.styles.textColor = [4, 120, 87];
      }
    }
  });

  applyComplianceFooterToAllPages(doc, data.footerText);
  doc.save(data.fileName);
  return data;
}

export async function downloadDeliveryChallanPdf(
  challan: DeliveryChallan,
  ewayBill?: EwayBill | null
): Promise<DeliveryChallanPdfData> {
  const data = buildDeliveryChallanPdfData(challan, ewayBill);
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 18;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(data.consignor.legalName.toUpperCase(), pageWidth / 2, y, { align: 'center' });
  y += 6;

  doc.setFontSize(11);
  doc.setTextColor(49, 46, 129);
  doc.text(data.documentTitle, pageWidth / 2, y, { align: 'center' });
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Challan No: ${data.challanNumber}   |   Date: ${data.challanDate}   |   Movement: ${data.reasonForTransportation}`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 6;

  if (data.distinctPersonsWarning) {
    const warnLines = doc.splitTextToSize(
      `DISTINCT PERSONS COMPLIANCE FLAG: ${data.distinctPersonsWarning}`,
      pageWidth - margin * 2 - 8
    );
    const boxH = warnLines.length * 4 + 6;
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(245, 158, 11);
    doc.roundedRect(margin, y, pageWidth - margin * 2, boxH, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(146, 64, 14);
    doc.text(warnLines, margin + 4, y + 5);
    y += boxH + 6;
  }

  // Consignor / Consignee side-by-side table
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Consignor (Dispatching Branch)', 'Consignee (Receiving Branch)']],
    body: [
      [
        `${data.consignor.legalName}\n${data.consignor.address}\nGSTIN: ${data.consignor.gstin}\nState Code: ${data.consignor.stateCode}`,
        `${data.consignee.legalName}\n${data.consignee.address}\nGSTIN: ${data.consignee.gstin}\nState Code: ${data.consignee.stateCode}`
      ]
    ],
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 3, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' }
  });

  y = getLastTableY(doc, y + 32) + 6;

  // Goods table
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Item Description', 'HSN Code', 'Quantity', 'Declared Value', 'Tax Payable']],
    body: data.items.map(it => [
      it.itemName,
      it.hsnCode,
      it.quantityText,
      it.declaredValueText,
      it.taxPayableText
    ]),
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.8, textColor: [15, 23, 42] },
    headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' },
      4: { halign: 'right' }
    }
  });

  y = getLastTableY(doc, y + 26) + 8;

  if (data.ewayBillRef) {
    y = ensureSpace(doc, y, 16);
    doc.setFillColor(238, 242, 255);
    doc.setDrawColor(199, 210, 254);
    doc.roundedRect(margin, y, pageWidth - margin * 2, 12, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(49, 46, 129);
    doc.text(`Attached E-Way Bill: ${data.ewayBillRef.ewbNo}`, margin + 4, y + 7.5);
    doc.setFont('helvetica', 'normal');
    doc.text(`Valid Until: ${data.ewayBillRef.validUntil}`, pageWidth - margin - 4, y + 7.5, {
      align: 'right'
    });
    y += 18;
  }

  y = ensureSpace(doc, y, 26);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text('Certified that the particulars given above are true and correct.', margin, y + 6);
  doc.text(
    'Draft challan for demonstration - not certified for statutory filing without accountant verification.',
    margin,
    y + 11
  );

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(data.signatoryLabel, pageWidth - margin, y + 6, { align: 'right' });
  doc.line(pageWidth - margin - 46, y + 18, pageWidth - margin, y + 18);
  doc.setFont('helvetica', 'normal');
  doc.text('Authorized Signatory', pageWidth - margin, y + 22, { align: 'right' });

  applyComplianceFooterToAllPages(doc, data.footerText);
  doc.save(data.fileName);
  return data;
}

export async function downloadEwayBillPdf(ewayBill: EwayBill): Promise<EwayBillPdfData> {
  const data = buildEwayBillPdfData(ewayBill);
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 14;

  // Prominent Sandbox Header Banner
  doc.setFillColor(254, 243, 199);
  doc.setDrawColor(245, 158, 11);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 10, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(146, 64, 14);
  doc.text(data.bannerText, pageWidth / 2, y + 6.5, { align: 'center' });
  y += 15;

  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(data.documentTitle, pageWidth / 2, y, { align: 'center' });
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `e-Way Bill No: ${data.ewbNo}   |   Generated: ${data.ewbDateText}   |   Status: ${data.status}`,
    pageWidth / 2,
    y,
    { align: 'center' }
  );
  y += 7;

  // PART-A
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['PART - A: Supplier (From)', 'PART - A: Recipient (To)']],
    body: [
      [
        `GSTIN: ${data.supplier.gstin}\n${data.supplier.tradeName}\n${data.supplier.address}`,
        `GSTIN: ${data.recipient.gstin}\n${data.recipient.tradeName}\n${data.recipient.address}`
      ]
    ],
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 3, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' }
  });

  y = getLastTableY(doc, y + 28) + 4;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Document No & Date', 'Document Type', 'Value of Goods']],
    body: [[data.documentNoAndDate, data.documentType, data.consignmentValueText]],
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [248, 250, 252], textColor: [71, 85, 105], fontStyle: 'bold' },
    columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } }
  });

  y = getLastTableY(doc, y + 18) + 4;

  // Items Table
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Product', 'HSN', 'Quantity', 'Taxable Value']],
    body: data.items.map(it => [it.productName, it.hsnCode, it.quantityText, it.taxableAmountText]),
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      1: { halign: 'center' },
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' }
    }
  });

  y = getLastTableY(doc, y + 24) + 6;
  y = ensureSpace(doc, y, 28);

  // PART-B
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['PART - B: Conveyance & Validity Details', '']],
    body: [
      ['Mode of Transport', data.partB.transMode],
      ['Vehicle / Conveyance No', data.partB.vehicleNumber],
      ['Approx. Distance', data.partB.approxDistanceText],
      ['Transporter', data.partB.transporterText],
      ['Valid Until', data.partB.validUntilText]
    ],
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 60 } }
  });

  applyComplianceFooterToAllPages(doc, data.footerText);
  doc.save(data.fileName);
  return data;
}

export async function downloadCustomerStatementPdf(
  params: BuildCustomerStatementPdfParams
): Promise<CustomerStatementPdfData> {
  const data = buildCustomerStatementPdfData(params);
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 18;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(30, 27, 75);
  doc.text(data.documentTitle, margin, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Generated On: ${data.generatedAtText}`, margin, y);
  y += 6;

  // Customer Details & Summary Metrics side-by-side
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Customer Account', 'Account Summary']],
    body: [
      [
        `${data.customer.name}\nGSTIN: ${data.customer.gstin}\nState: ${data.customer.state}\nEmail: ${data.customer.email} | Contact: ${data.customer.contact}\nAddress: ${data.customer.address}`,
        `Lifetime Ordering Volume: ${data.metrics.totalOrderedText}\nTotal Invoiced: ${data.metrics.totalInvoicedText}\nTotal Paid: ${data.metrics.totalPaidText}\nOutstanding Balance Due: ${data.metrics.balanceDueText}\nOverdue Invoices: ${data.metrics.overdueCount}`
      ]
    ],
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 3, textColor: [15, 23, 42] },
    headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255], fontStyle: 'bold' }
  });

  y = getLastTableY(doc, y + 34) + 6;

  // Receivables Aging Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Receivables Aging Breakdown', margin, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Aging Bucket', 'Invoices', 'Outstanding Amount']],
    body: data.agingRows.map(r => [r.bucketLabel, String(r.count), r.amountText]),
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.3, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'center' }, 2: { halign: 'right', fontStyle: 'bold' } }
  });

  y = getLastTableY(doc, y + 32) + 6;
  y = ensureSpace(doc, y, 26);

  // Invoices Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Invoices (${data.invoiceRows.length})`, margin, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Invoice ID', 'Date', 'Due Date', 'Total', 'Paid', 'Balance', 'Status']],
    body:
      data.invoiceRows.length > 0
        ? data.invoiceRows.map(r => [
            r.invoiceId,
            r.date,
            r.dueDate,
            r.totalText,
            r.paidText,
            r.balanceText,
            r.statusText
          ])
        : [['No sales invoices recorded', '', '', '', '', '', '']],
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [49, 46, 129], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' }
    }
  });

  y = getLastTableY(doc, y + 26) + 6;
  y = ensureSpace(doc, y, 26);

  // Chronological Ledger Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Chronological Activity Ledger', margin, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [['Date', 'Type', 'Ref ID', 'Description', 'Amount']],
    body:
      data.ledgerRows.length > 0
        ? data.ledgerRows.map(r => [r.date, r.type, r.refId, r.description, r.amountText])
        : [['No ledger events recorded', '', '', '', '']],
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } }
  });

  // Unused pageWidth lint guard not needed, keep clean
  void pageWidth;
  applyComplianceFooterToAllPages(doc, data.footerText);
  doc.save(data.fileName);
  return data;
}
