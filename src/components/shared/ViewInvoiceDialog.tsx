import React, { useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Info,
  Package,
  Printer,
  QrCode,
  RefreshCcw,
  XCircle
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTrigger
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import {
  Customer,
  EwayBill,
  EwayBillSettings,
  InventoryItem,
  Invoice,
  Payment,
  SalesOrder,
  Staff,
  Warehouse
} from '../../types';
import { LOCALES, Language } from '../../locales';
import EwayBillPanel, {
  EwayBillCancelPayload,
  EwayBillGeneratePayload,
  EwayBillVehicleUpdatePayload
} from '../../components/EwayBillPanel';
import { Clock as AppClock } from '../../rules/clock';
import { deliveryFollowUp, invoiceView } from '../../rules/derived';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../../rules/ewayBill';
import { getRoleDefaultSwitches } from '../../rules/permissions';
import { DEFAULT_TAX_SETTINGS, TaxSettings } from '../../rules/tax';
import {
  buildNicEinvoiceJsonPayload,
  buildNicSimulationSidecarPayload,
  buildSimulatedIrnMatrix,
  evaluateEinvoiceReadiness,
  getNicDraftFileName,
  getNicSimulationSidecarFileName
} from '../../rules/einvoice';
import { useActionGate } from '../../hooks/useInventoryStore';
import { openPrintablePage, printElement } from '../../utils/printElement';

export function ViewInvoiceDialog({
  invoice,
  order,
  customer,
  inventory,
  payments = [],
  now,
  deliveryFollowUpDays = 7,
  trigger,
  onGenerateIRN,
  warehouses,
  ewayBills = [],
  currentUser,
  language = 'en',
  ewbSettings = DEFAULT_EWAY_BILL_SETTINGS,
  taxSettings = DEFAULT_TAX_SETTINGS,
  onGenerateEwb,
  onUpdateEwbVehicle,
  onCancelEwb
}: {
  invoice?: Invoice;
  order?: SalesOrder;
  customer?: Customer;
  inventory: InventoryItem[];
  payments?: Payment[];
  now?: Date;
  deliveryFollowUpDays?: number;
  trigger: React.ReactElement;
  onGenerateIRN?: (invoiceId: string) => void;
  warehouses?: Warehouse[];
  ewayBills?: EwayBill[];
  currentUser?: Staff;
  language?: Language;
  ewbSettings?: EwayBillSettings;
  taxSettings?: TaxSettings;
  onGenerateEwb?: (invoice: Invoice, order: SalesOrder, payload: EwayBillGeneratePayload) => Promise<void>;
  onUpdateEwbVehicle?: (ewbNo: string, payload: EwayBillVehicleUpdatePayload) => Promise<void>;
  onCancelEwb?: (ewbNo: string, payload: EwayBillCancelPayload) => Promise<void>;
}) {
  const irnGate = useActionGate(currentUser, 'generateIrn', language);
  const printRef = useRef<HTMLDivElement>(null);
  if (!invoice || !order) return null;

  const effectiveNow = now ?? AppClock.getCurrentDate();
  const invView = invoiceView(invoice, payments, effectiveNow);
  const deliveryView = deliveryFollowUp(order, effectiveNow, deliveryFollowUpDays);
  const t = LOCALES[language];
  const sellerWarehouse = warehouses?.[0];
  const sellerLegalName = sellerWarehouse?.legalName || sellerWarehouse?.name || 'InvPredict';
  const sellerGstinDisplay = sellerWarehouse?.gstin || 'GSTIN not configured';
  const sellerStateName = sellerWarehouse?.state || taxSettings.homeStateName || 'Maharashtra';
  const sellerStateCode = sellerWarehouse?.stateCode || taxSettings.homeStateCode || '27';
  const sellerAddress =
    sellerWarehouse?.addressLines?.join(', ') || sellerWarehouse?.location || 'Address not configured';

  const existingEwb = ewayBills.find(b => b.documentRefId === invoice.id || b.documentRefId === order.id);

  const readiness = evaluateEinvoiceReadiness({
    invoice,
    order,
    customer,
    sellerWarehouse,
    inventory,
    taxSettings
  });

  const taxableAmount =
    invoice.taxableAmount ?? order.items.reduce((sum, item) => sum + item.quantity * item.rate, 0);
  const customerState = customer?.state || sellerStateName;
  const isIntraState = customerState.trim().toLowerCase() === sellerStateName.trim().toLowerCase();
  const cgst = invoice.cgst ?? (isIntraState ? (invoice.totalAmount - taxableAmount) / 2 : 0);
  const sgst = invoice.sgst ?? (isIntraState ? (invoice.totalAmount - taxableAmount) / 2 : 0);
  const igst = invoice.igst ?? (!isIntraState ? invoice.totalAmount - taxableAmount : 0);

  const triggerJsonDownload = (data: unknown, fileName: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadNicJson = () => {
    const payload = buildNicEinvoiceJsonPayload({
      invoice,
      order,
      customer,
      sellerWarehouse,
      inventory,
      taxSettings
    });
    triggerJsonDownload(payload, getNicDraftFileName(invoice.id));
  };

  const handleDownloadSimulationSidecar = () => {
    const sidecar = buildNicSimulationSidecarPayload({
      invoice,
      order,
      customer,
      sellerWarehouse,
      inventory,
      taxSettings
    });
    triggerJsonDownload(sidecar, getNicSimulationSidecarFileName(invoice.id));
  };

  const irnMatrix = invoice.irnGenerated && invoice.irn ? buildSimulatedIrnMatrix(invoice.irn, 9) : null;
  const irnButtonDisabledReason = !irnGate.allowed
    ? irnGate.reason
    : !readiness.canSimulate
      ? readiness.blockingReasons[0] || 'Invoice is not ready for E-Invoice simulation.'
      : undefined;

  return (
    <Dialog>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-[750px] bg-white border-0 shadow-2xl p-0">
        <div ref={printRef} className="p-8 space-y-6 max-h-[90vh] overflow-y-auto print:p-0 print:max-h-none">
          {/* Header */}
          <div className="flex justify-between items-start">
            <div className="space-y-1">
              <div className="flex items-center gap-2 mb-2">
                <div className="bg-indigo-600 p-1.5 rounded-lg">
                  <Package className="text-white w-5 h-5" />
                </div>
                <span className="font-bold text-xl tracking-tighter">{sellerLegalName}</span>
              </div>
              <p className="text-xs text-indigo-900 font-bold">
                GSTIN: {sellerGstinDisplay} (State {sellerStateCode})
              </p>
              <p className="text-xs text-gray-500">
                {sellerAddress}
                {sellerWarehouse?.pin ? ` — PIN ${sellerWarehouse.pin}` : ''}
              </p>
            </div>
            <div className="text-right">
              <h1 className="text-4xl font-black text-indigo-900 uppercase tracking-tight">Invoice</h1>
              <p className="text-gray-500 font-bold"># {invoice.id}</p>
            </div>
          </div>

          <Separator className="bg-gray-100" />

          {/* Simulated E-Invoicing (IRN) Section */}
          {invoice.irnGenerated ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col sm:flex-row gap-4 items-start sm:items-center">
              <div
                className="bg-white p-2 border border-amber-300 rounded-xl shadow-sm flex-shrink-0"
                title="Deterministic local SHA-256 preview matrix — NOT a NIC-signed QR code"
              >
                {irnMatrix && (
                  <svg
                    viewBox={`0 0 ${irnMatrix.length} ${irnMatrix.length}`}
                    className="w-16 h-16 block"
                    role="img"
                    aria-label="Simulated IRN deterministic preview pattern (not NIC signed)"
                  >
                    <rect width={irnMatrix.length} height={irnMatrix.length} fill="#ffffff" />
                    {irnMatrix.map((row, rIdx) =>
                      row.map((filled, cIdx) =>
                        filled ? (
                          <rect
                            key={`${rIdx}-${cIdx}`}
                            x={cIdx}
                            y={rIdx}
                            width={1}
                            height={1}
                            fill="#0f172a"
                          />
                        ) : null
                      )
                    )}
                  </svg>
                )}
                <p className="text-[7px] text-center font-bold text-amber-700 font-mono mt-1">
                  SIMULATED
                </p>
              </div>
              <div className="flex-1 space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[9px] bg-amber-600 text-white font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">
                    {t.einvoiceSimulatedBadge}
                  </span>
                  <span className="text-[9px] bg-slate-200 text-slate-700 font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">
                    {t.einvoiceNotSignedLabel}
                  </span>
                  <span className="text-xs text-gray-500 font-medium">
                    Sim Ack No: <strong className="text-gray-800 font-mono">{invoice.ackNumber}</strong>
                  </span>
                  <span className="text-xs text-gray-500 font-medium">
                    Timestamp: <strong className="text-gray-800">{invoice.ackDate}</strong>
                  </span>
                </div>
                <p className="text-[10px] text-gray-700 font-mono break-all" title={invoice.irn}>
                  <strong>Simulated IRN (SHA-256):</strong> {invoice.irn}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[10px] text-amber-800">
                    Local deterministic SHA-256 simulation (FY {readiness.financialYear}) — not submitted to or
                    cryptographically signed by the NIC IRP.
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5" data-no-print>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadNicJson}
                      className="h-7 text-[11px] border-indigo-200 text-indigo-700 hover:bg-indigo-50 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5 mr-1.5" />
                      {t.downloadNicJsonDraft}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadSimulationSidecar}
                      className="h-7 text-[11px] border-amber-200 text-amber-800 hover:bg-amber-50 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5 mr-1.5" />
                      Simulation Sidecar
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            onGenerateIRN && (
              <div
                data-no-print
                className={`p-4 border rounded-2xl space-y-3 ${
                  readiness.status === 'ready'
                    ? 'bg-indigo-50/70 border-indigo-200'
                    : readiness.status === 'not_applicable'
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-amber-50/70 border-amber-200'
                }`}
              >
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <QrCode className="w-4 h-4 text-indigo-600" />
                      {t.einvoiceReadinessTitle}
                      <span
                        className={`ml-1 text-[9px] font-bold px-2 py-0.5 rounded-full uppercase ${
                          readiness.status === 'ready'
                            ? 'bg-emerald-100 text-emerald-800'
                            : readiness.status === 'not_applicable'
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-amber-200 text-amber-900'
                        }`}
                      >
                        {readiness.status === 'ready'
                          ? 'Ready (B2B)'
                          : readiness.status === 'not_applicable'
                            ? 'Not Applicable (B2C)'
                            : 'Action Required'}
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Generates a local deterministic SHA-256 IRN preview and NIC Schema v1.1 draft JSON (not
                      submitted to NIC IRP).
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadNicJson}
                      className="h-8 text-[11px] border-slate-300 bg-white text-slate-700 hover:bg-slate-50 rounded-xl"
                    >
                      <Download className="w-3.5 h-3.5 mr-1" />
                      NIC JSON
                    </Button>
                    {!irnButtonDisabledReason ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onGenerateIRN(invoice.id)}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs px-3.5 py-1.5 rounded-xl flex items-center gap-1.5"
                      >
                        <RefreshCcw className="w-3.5 h-3.5" />
                        {t.simulateEinvoiceIrn}
                      </Button>
                    ) : (
                      <div className="relative group inline-block" title={irnButtonDisabledReason}>
                        <Button
                          type="button"
                          size="sm"
                          disabled
                          className="bg-indigo-600 opacity-50 cursor-not-allowed text-white text-xs px-3.5 py-1.5 rounded-xl flex items-center gap-1.5"
                        >
                          <RefreshCcw className="w-3.5 h-3.5" />
                          {t.simulateEinvoiceIrn}
                        </Button>
                        <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-72 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                          {irnButtonDisabledReason}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Pre-flight Readiness Checklist */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-slate-200/70">
                  {readiness.checks.map(check => {
                    const isInfoNotApplicable =
                      readiness.status === 'not_applicable' &&
                      (check.key === 'b2bApplicability' || check.key === 'buyerGstin');
                    return (
                      <div
                        key={check.key}
                        className="flex items-start gap-1.5 text-[11px] leading-snug"
                        title={check.message}
                      >
                        {check.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : isInfoNotApplicable ? (
                          <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        )}
                        <span className={check.passed ? 'text-slate-700' : 'text-slate-900 font-medium'}>
                          <strong>{check.label}:</strong> {check.message}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )
          )}

          {/* Billing Info */}
          <div className="grid grid-cols-2 gap-8">
            <div>
              <p className="text-[10px] uppercase font-bold text-gray-400 tracking-widest mb-2">Bill To</p>
              <h3 className="font-bold text-lg text-gray-900">{customer?.name || order.customerName}</h3>
              <p className="text-sm text-gray-500 leading-relaxed">{customer?.address || 'No address provided'}</p>
              <div className="mt-2 text-sm text-gray-500 space-y-0.5">
                <p>Email: {customer?.email || 'N/A'}</p>
                <p>Contact: {customer?.contact || 'N/A'}</p>
                {customer?.gstin && (
                  <p className="font-bold text-indigo-900">
                    GSTIN: {customer.gstin} ({customerState})
                  </p>
                )}
                {!customer?.gstin && (
                  <p className="text-[11px] text-amber-600 italic flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> Unregistered Consumer (B2C)
                  </p>
                )}
              </div>
            </div>
            <div className="bg-gray-50 p-6 rounded-2xl space-y-4">
              <div className="flex justify-between border-b pb-2 border-gray-200">
                <span className="text-gray-500 text-xs font-medium">Invoice Date</span>
                <span className="text-gray-900 text-xs font-bold">{invoice.date}</span>
              </div>
              <div className="flex justify-between border-b pb-2 border-gray-200">
                <span className="text-gray-500 text-xs font-medium">Due Date</span>
                <span className="text-gray-900 text-xs font-bold">{invoice.dueDate}</span>
              </div>
              <div className="flex justify-between border-b pb-2 border-gray-200">
                <span className="text-gray-500 text-xs font-medium">Sales Order</span>
                <span className="text-gray-900 text-xs font-bold">{invoice.orderId}</span>
              </div>
              <div className="flex justify-between pt-1">
                <span className="text-gray-500 text-xs font-medium">Place of Supply</span>
                <span className="text-gray-900 text-xs font-bold">{customerState}</span>
              </div>
              <div className="flex justify-between items-start gap-2 pt-1">
                <span className="text-gray-500 text-xs font-medium">Status</span>
                <div className="flex flex-col items-end gap-1">
                  <Badge
                    className={`h-5 text-[10px] font-bold ${
                      invView.status === 'paid'
                        ? 'bg-green-600 text-white'
                        : invView.status === 'overdue'
                          ? 'bg-red-600 text-white'
                          : invView.status === 'partial'
                            ? 'bg-amber-500 text-white'
                            : invView.status === 'unpaid'
                              ? 'bg-orange-500 text-white'
                              : 'bg-slate-500 text-white'
                    }`}
                  >
                    {invView.status === 'overdue'
                      ? `OVERDUE (${invView.daysOverdue}d)`
                      : invView.status.toUpperCase()}
                  </Badge>
                  {invView.partiallyPaid && (
                    <Badge className="bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-semibold">
                      Partial: ₹{invView.paidAmount.toLocaleString()} paid
                    </Badge>
                  )}
                  {deliveryView.needsFollowUp && deliveryView.chipLabel && (
                    <Badge className="bg-amber-50 text-amber-900 border border-amber-300 text-[9px] font-semibold">
                      {deliveryView.chipLabel}
                    </Badge>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Line Items */}
          <div className="border border-gray-200 rounded-2xl overflow-hidden">
            <Table>
              <TableHeader className="bg-gray-50">
                <TableRow>
                  <TableHead className="text-xs font-bold text-gray-500">Item Description</TableHead>
                  <TableHead className="text-xs font-bold text-gray-500 text-center">HSN/SAC</TableHead>
                  <TableHead className="text-xs font-bold text-gray-500 text-center">Rate (%)</TableHead>
                  <TableHead className="text-xs font-bold text-gray-500 text-center">Qty</TableHead>
                  <TableHead className="text-xs font-bold text-gray-500 text-right">Taxable Rate</TableHead>
                  <TableHead className="text-xs font-bold text-gray-500 text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoice.lines && invoice.lines.length > 0
                  ? invoice.lines.map((line, idx) => {
                      const invItem = inventory.find(i => i.id === line.itemId);
                      return (
                        <TableRow key={idx}>
                          <TableCell>
                            <div className="font-bold text-gray-900">
                              {line.itemName || invItem?.name || 'Unknown Item'}
                            </div>
                            <div className="text-[10px] text-gray-400 font-mono uppercase">
                              {invItem?.sku || 'N/A'}
                            </div>
                          </TableCell>
                          <TableCell className="text-center font-mono text-xs">
                            {line.hsnCode || invItem?.hsnCode || '9987'}
                          </TableCell>
                          <TableCell className="text-center text-xs">{line.gstRate}%</TableCell>
                          <TableCell className="text-center font-medium text-xs">
                            {line.quantity} {line.uqc || invItem?.unit}
                          </TableCell>
                          <TableCell className="text-right text-xs">
                            ₹{line.unitPrice.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right font-bold text-xs">
                            ₹{line.taxableAmount.toLocaleString()}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  : order.items.map((item, idx) => {
                      const invItem = inventory.find(i => i.id === item.itemId);
                      return (
                        <TableRow key={idx}>
                          <TableCell>
                            <div className="font-bold text-gray-900">{invItem?.name || 'Unknown Item'}</div>
                            <div className="text-[10px] text-gray-400 font-mono uppercase">
                              {invItem?.sku || 'N/A'}
                            </div>
                          </TableCell>
                          <TableCell className="text-center font-mono text-xs">
                            {invItem?.hsnCode || '9987'}
                          </TableCell>
                          <TableCell className="text-center text-xs">{invItem?.gstRate ?? 18}%</TableCell>
                          <TableCell className="text-center font-medium text-xs">
                            {item.quantity} {invItem?.unit}
                          </TableCell>
                          <TableCell className="text-right text-xs">₹{item.rate.toLocaleString()}</TableCell>
                          <TableCell className="text-right font-bold text-xs">
                            ₹{(item.quantity * item.rate).toLocaleString()}
                          </TableCell>
                        </TableRow>
                      );
                    })}
              </TableBody>
            </Table>
          </div>

          {/* Totals */}
          <div className="flex justify-end pt-2">
            <div className="w-72 space-y-2 text-sm">
              <div className="flex justify-between text-gray-500">
                <span>Taxable Amount</span>
                <span>₹{taxableAmount.toLocaleString()}</span>
              </div>
              {cgst > 0 && (
                <div className="flex justify-between text-gray-500 text-xs">
                  <span>Central Tax (CGST)</span>
                  <span>₹{cgst.toLocaleString()}</span>
                </div>
              )}
              {sgst > 0 && (
                <div className="flex justify-between text-gray-500 text-xs">
                  <span>State Tax (SGST)</span>
                  <span>₹{sgst.toLocaleString()}</span>
                </div>
              )}
              {igst > 0 && (
                <div className="flex justify-between text-gray-500 text-xs">
                  <span>Integrated Tax (IGST)</span>
                  <span>₹{igst.toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between text-indigo-900 text-xs font-bold bg-indigo-50/50 p-2 rounded-xl">
                <span>Total GST Tax Component</span>
                <span>₹{(cgst + sgst + igst).toLocaleString()}</span>
              </div>
              <Separator />
              <div className="flex justify-between items-center py-1">
                <span className="text-base font-bold text-gray-900">Grand Total (Inclusive of Tax)</span>
                <span className="text-xl font-black text-indigo-600">
                  ₹{invoice.totalAmount.toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between text-xs font-bold p-2 bg-green-50 text-emerald-700 rounded-xl">
                <span>Amount Paid</span>
                <span>₹{invView.paidAmount.toLocaleString()}</span>
              </div>
              {invView.balance > 0 && (
                <div className="flex justify-between text-xs font-bold p-2 bg-red-50 text-red-700 rounded-xl">
                  <span>Balance Due</span>
                  <span>₹{invView.balance.toLocaleString()}</span>
                </div>
              )}
            </div>
          </div>

          {/* E-Way Bill Panel: available on Packed/Pending order invoice when not draft and not void, or if already generated */}
          {invView.status !== 'draft' &&
            invView.status !== 'void' &&
            (order.status === 'pending' || existingEwb) && (
              <div data-no-print>
              <EwayBillPanel
                now={effectiveNow}
                documentRefId={invoice.id}
                documentRefType="invoice"
                documentNumber={invoice.id}
                documentDate={invoice.date}
                consignmentValue={invoice.totalAmount}
                fromWarehouse={
                  sellerWarehouse || {
                    id: 'wh-1',
                    name: 'Main Warehouse',
                    location: 'Mumbai',
                    city: 'Mumbai',
                    stateCode: '27',
                    gstin: '27AAAAA0000A1Z2',
                    pin: '400001'
                  }
                }
                toParty={{
                  gstin: customer?.gstin,
                  legalName: customer?.legalName || customer?.name,
                  tradeName: customer?.name,
                  addressLines: customer?.addressLines || [customer?.address || 'Mumbai'],
                  place: customer?.city || customer?.state || 'Mumbai',
                  stateCode: customer?.stateCode || '27',
                  pin: customer?.pin || '400050'
                }}
                items={
                  invoice.lines && invoice.lines.length > 0
                    ? invoice.lines.map(line => {
                        const invItem = inventory.find(i => i.id === line.itemId);
                        return {
                          productId: line.itemId,
                          productName: line.itemName || invItem?.name || 'Goods',
                          hsnCode: line.hsnCode || invItem?.hsnCode || '5208',
                          quantity: line.quantity,
                          unit: line.uqc || invItem?.unit || 'units',
                          taxableAmount: line.taxableAmount,
                          gstRate: line.gstRate
                        };
                      })
                    : order.items.map(it => {
                        const invItem = inventory.find(i => i.id === it.itemId);
                        return {
                          productId: it.itemId,
                          productName: invItem?.name || 'Goods',
                          hsnCode: invItem?.hsnCode || '5208',
                          quantity: it.quantity,
                          unit: invItem?.unit || 'units',
                          taxableAmount: it.quantity * it.rate,
                          gstRate: invItem?.gstRate ?? 18
                        };
                      })
                }
                existingEwb={existingEwb}
                currentUser={
                  currentUser || {
                    id: 'usr-1',
                    name: 'User',
                    role: 'admin',
                    email: 'user@company.com',
                    permissions: getRoleDefaultSwitches('admin')
                  }
                }
                language={language}
                settings={ewbSettings}
                onGenerate={payload =>
                  onGenerateEwb ? onGenerateEwb(invoice, order, payload) : Promise.resolve()
                }
                onUpdateVehicle={(ewbNo, payload) =>
                  onUpdateEwbVehicle ? onUpdateEwbVehicle(ewbNo, payload) : Promise.resolve()
                }
                onCancel={(ewbNo, payload) =>
                  onCancelEwb ? onCancelEwb(ewbNo, payload) : Promise.resolve()
                }
              />
              </div>
            )}

          <DialogFooter className="pt-4 border-t border-gray-100 sm:justify-between items-center">
            <p className="text-[10px] text-gray-500 italic">
              Computer-generated draft invoice ({t.notCertifiedNotice}).
            </p>
            <div data-no-print className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="rounded-xl border-gray-200 h-9 text-xs"
                onClick={handleDownloadNicJson}
              >
                <Download className="w-4 h-4 mr-1.5" /> {t.downloadNicJsonDraft}
              </Button>
              {invoice.irnGenerated && (
                <Button
                  type="button"
                  variant="outline"
                  className="rounded-xl border-amber-200 text-amber-800 hover:bg-amber-50 h-9 text-xs"
                  onClick={handleDownloadSimulationSidecar}
                >
                  <Download className="w-4 h-4 mr-1.5" /> Simulation Sidecar
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                className="rounded-xl border-gray-200 h-9 text-xs"
                onClick={() => openPrintablePage(printRef.current, { title: `Invoice ${invoice.id}` })}
              >
                <ExternalLink className="w-3.5 h-3.5 mr-1.5" /> Open printable page
              </Button>
              <Button
                type="button"
                className="bg-indigo-600 text-white rounded-xl shadow-lg shadow-indigo-100 h-9 text-xs"
                onClick={() => void printElement(printRef.current, { title: `Invoice ${invoice.id}` })}
              >
                <Printer className="w-4 h-4 mr-1.5" /> Print
              </Button>
            </div>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
