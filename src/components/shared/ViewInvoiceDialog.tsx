import React from 'react';
import { Package, QrCode, RefreshCcw, Printer } from 'lucide-react';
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
import { DEFAULT_EWAY_BILL_SETTINGS } from '../../rules/ewayBill';
import { getRoleDefaultSwitches } from '../../rules/permissions';

export function ViewInvoiceDialog({
  invoice,
  order,
  customer,
  inventory,
  trigger,
  onGenerateIRN,
  warehouses,
  ewayBills = [],
  currentUser,
  language = 'en',
  ewbSettings = DEFAULT_EWAY_BILL_SETTINGS,
  onGenerateEwb,
  onUpdateEwbVehicle,
  onCancelEwb
}: {
  invoice?: Invoice;
  order?: SalesOrder;
  customer?: Customer;
  inventory: InventoryItem[];
  trigger: React.ReactElement;
  onGenerateIRN?: (invoiceId: string) => void;
  warehouses?: Warehouse[];
  ewayBills?: EwayBill[];
  currentUser?: Staff;
  language?: Language;
  ewbSettings?: EwayBillSettings;
  onGenerateEwb?: (invoice: Invoice, order: SalesOrder, payload: EwayBillGeneratePayload) => Promise<void>;
  onUpdateEwbVehicle?: (ewbNo: string, payload: EwayBillVehicleUpdatePayload) => Promise<void>;
  onCancelEwb?: (ewbNo: string, payload: EwayBillCancelPayload) => Promise<void>;
}) {
  if (!invoice || !order) return null;

  const existingEwb = ewayBills.find(b => b.documentRefId === invoice.id || b.documentRefId === order.id);

  const taxableAmount = invoice.taxableAmount ?? order.items.reduce((sum, item) => sum + (item.quantity * item.rate), 0);
  const customerState = customer?.state || 'Maharashtra';
  const isIntraState = customerState.toLowerCase() === 'maharashtra';
  const cgst = invoice.cgst ?? (isIntraState ? (invoice.totalAmount - taxableAmount) / 2 : 0);
  const sgst = invoice.sgst ?? (isIntraState ? (invoice.totalAmount - taxableAmount) / 2 : 0);
  const igst = invoice.igst ?? (!isIntraState ? (invoice.totalAmount - taxableAmount) : 0);

  return (
    <Dialog>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-[750px] bg-white border-0 shadow-2xl p-0">
        <div className="p-8 space-y-6 max-h-[90vh] overflow-y-auto print:p-0 print:max-h-none">
          {/* Header */}
          <div className="flex justify-between items-start">
            <div className="space-y-1">
              <div className="flex items-center gap-2 mb-2">
                <div className="bg-indigo-600 p-1.5 rounded-lg">
                  <Package className="text-white w-5 h-5" />
                </div>
                <span className="font-bold text-xl tracking-tighter">InvPredict</span>
              </div>
              <p className="text-xs text-indigo-900 font-bold">GSTIN: 27AAAAA0000A1Z5 (MH)</p>
              <p className="text-xs text-gray-400">123 Industrial Hub, Cyber City, Mumbai, India</p>
            </div>
            <div className="text-right">
              <h1 className="text-4xl font-black text-indigo-900 uppercase tracking-tight">Invoice</h1>
              <p className="text-gray-500 font-bold"># {invoice.id}</p>
            </div>
          </div>

          <Separator className="bg-gray-100" />

          {/* E-Invoicing Registration Section */}
          {invoice.irnGenerated ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex gap-4 items-center">
              <div className="bg-white p-2 border border-gray-200 rounded-xl shadow-sm flex-shrink-0">
                <div className="w-16 h-16 grid grid-cols-4 gap-1 p-1 bg-black">
                  {Array.from({ length: 16 }).map((_, i) => (
                    <div key={i} className={`rounded-sm ${i % 3 === 0 || i % 5 === 1 ? 'bg-white' : 'bg-black'}`} />
                  ))}
                </div>
                <p className="text-[7px] text-center font-bold text-zinc-500 font-mono mt-1">IRP SIGNED</p>
              </div>
              <div className="flex-1 space-y-1">
                <div className="flex items-center gap-3">
                  <span className="text-[9px] bg-emerald-600 text-white font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">E-Invoice / IRN Active</span>
                  <span className="text-xs text-gray-500 font-medium">Ack No: <strong className="text-gray-800">{invoice.ackNumber}</strong></span>
                  <span className="text-xs text-gray-500 font-medium">Ack Date: <strong className="text-gray-800">{invoice.ackDate}</strong></span>
                </div>
                <p className="text-[10px] text-gray-600 font-mono break-all line-clamp-1" title={invoice.irn}>
                  <strong>IRN:</strong> {invoice.irn}
                </p>
                <p className="text-[9px] text-gray-400">Simulated local IRN reference for demonstration only — not signed by or submitted to the NIC portal.</p>
              </div>
            </div>
          ) : (
            onGenerateIRN && (
              <div className="p-4 bg-indigo-50 border border-indigo-100 rounded-2xl flex justify-between items-center">
                <div>
                  <h4 className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                    <QrCode className="w-4 h-4" /> IRP E-Invoicing Registration Pending
                  </h4>
                  <p className="text-[11px] text-indigo-700 mt-0.5">Generate IRN on GSTR portal block to obtain digit signature and IRN reference.</p>
                </div>
                <Button
                  size="sm"
                  onClick={() => onGenerateIRN(invoice.id)}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs px-4 py-1.5 rounded-xl flex items-center gap-1.5"
                >
                  <RefreshCcw className="w-3.5 h-3.5" />
                  Register E-Invoice
                </Button>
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
                {customer?.gstin && <p className="font-bold text-indigo-900">GSTIN: {customer.gstin} ({customerState})</p>}
                {!customer?.gstin && <p className="text-[11px] text-amber-600 italic">Unregistered Consumer (B2C)</p>}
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
              <div className="flex justify-between pt-1">
                <span className="text-gray-500 text-xs font-medium">Status</span>
                <Badge className={`h-5 text-[10px] ${
                  invoice.status === 'paid' ? 'bg-green-500 text-white' : 'bg-amber-500 text-white'
                }`}>
                  {invoice.status.toUpperCase()}
                </Badge>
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
                            <div className="font-bold text-gray-900">{line.itemName || invItem?.name || 'Unknown Item'}</div>
                            <div className="text-[10px] text-gray-400 font-mono uppercase">{invItem?.sku || 'N/A'}</div>
                          </TableCell>
                          <TableCell className="text-center font-mono text-xs">{line.hsnCode || invItem?.hsnCode || '9987'}</TableCell>
                          <TableCell className="text-center text-xs">{line.gstRate}%</TableCell>
                          <TableCell className="text-center font-medium text-xs">{line.quantity} {line.uqc || invItem?.unit}</TableCell>
                          <TableCell className="text-right text-xs">₹{line.unitPrice.toLocaleString()}</TableCell>
                          <TableCell className="text-right font-bold text-xs">₹{line.taxableAmount.toLocaleString()}</TableCell>
                        </TableRow>
                      );
                    })
                  : order.items.map((item, idx) => {
                      const invItem = inventory.find(i => i.id === item.itemId);
                      return (
                        <TableRow key={idx}>
                          <TableCell>
                            <div className="font-bold text-gray-900">{invItem?.name || 'Unknown Item'}</div>
                            <div className="text-[10px] text-gray-400 font-mono uppercase">{invItem?.sku || 'N/A'}</div>
                          </TableCell>
                          <TableCell className="text-center font-mono text-xs">{invItem?.hsnCode || '9987'}</TableCell>
                          <TableCell className="text-center text-xs">{invItem?.gstRate ?? 18}%</TableCell>
                          <TableCell className="text-center font-medium text-xs">{item.quantity} {invItem?.unit}</TableCell>
                          <TableCell className="text-right text-xs">₹{item.rate.toLocaleString()}</TableCell>
                          <TableCell className="text-right font-bold text-xs">₹{(item.quantity * item.rate).toLocaleString()}</TableCell>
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
                <span className="text-xl font-black text-indigo-600">₹{invoice.totalAmount.toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-xs font-bold p-2 bg-green-50 text-emerald-700 rounded-xl">
                <span>Amount Paid</span>
                <span>₹{invoice.paidAmount.toLocaleString()}</span>
              </div>
              {invoice.totalAmount - invoice.paidAmount > 0 && (
                <div className="flex justify-between text-xs font-bold p-2 bg-red-50 text-red-700 rounded-xl">
                  <span>Balance Due</span>
                  <span>₹{(invoice.totalAmount - invoice.paidAmount).toLocaleString()}</span>
                </div>
              )}
            </div>
          </div>

          {/* E-Way Bill Panel: available on Packed/Pending order invoice when not draft and not void, or if already generated */}
          {invoice.status !== 'draft' && invoice.status !== 'void' && (order.status === 'pending' || existingEwb) && (
            <EwayBillPanel
              documentRefId={invoice.id}
              documentRefType="invoice"
              documentNumber={invoice.id}
              documentDate={invoice.date}
              consignmentValue={invoice.totalAmount}
              fromWarehouse={warehouses?.[0] || { id: 'wh-1', name: 'Main Warehouse', location: 'Mumbai', stateCode: '27', gstin: '27AAAAA0000A1Z5', pin: '400001' }}
              toParty={{
                gstin: customer?.gstin,
                legalName: customer?.legalName || customer?.name,
                tradeName: customer?.name,
                addressLines: customer?.addressLines || [customer?.address || 'Mumbai'],
                place: customer?.state || 'Mumbai',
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
              currentUser={currentUser || { id: 'usr-1', name: 'User', role: 'admin', email: 'user@company.com', permissions: getRoleDefaultSwitches('admin') }}
              language={language}
              settings={ewbSettings}
              onGenerate={(payload) => onGenerateEwb ? onGenerateEwb(invoice, order, payload) : Promise.resolve()}
              onUpdateVehicle={(ewbNo, payload) => onUpdateEwbVehicle ? onUpdateEwbVehicle(ewbNo, payload) : Promise.resolve()}
              onCancel={(ewbNo, payload) => onCancelEwb ? onCancelEwb(ewbNo, payload) : Promise.resolve()}
            />
          )}

          <DialogFooter className="pt-4 border-t border-gray-100 sm:justify-between items-center">
            <p className="text-[10px] text-gray-400 italic">Computer-generated draft invoice ({LOCALES[language].notCertifiedNotice}).</p>
            <div className="flex gap-2">
              <Button variant="outline" className="rounded-xl border-gray-200 h-9" onClick={() => window.print()}>
                <Printer className="w-4 h-4 mr-2" /> Print
              </Button>
              <Button className="bg-indigo-600 text-white rounded-xl shadow-lg shadow-indigo-100 h-9 text-xs">
                Email Customer
              </Button>
            </div>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
