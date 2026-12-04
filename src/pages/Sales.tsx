import React, { useState, useMemo } from 'react';
import { Scan, Plus, Truck, FileText, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { ScannerDialog } from '../components/shared/ScannerDialog';
import { ViewInvoiceDialog } from '../components/shared/ViewInvoiceDialog';
import {
  EwayBillCancelPayload,
  EwayBillGeneratePayload,
  EwayBillVehicleUpdatePayload
} from '../components/EwayBillPanel';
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
} from '../types';
import { Language, tText } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { deliveryFollowUp } from '../rules/derived';
import { validateSaleQuantity } from '../rules/stock';
import { determineEwbApplicability, DEFAULT_EWAY_BILL_SETTINGS } from '../rules/ewayBill';
import { guardAction, AuditLogWriter } from '../rules/permissions';
import { TaxSettings } from '../rules/tax';
import { useActionGate } from '../hooks/useInventoryStore';
import { notify } from '../utils/toastBus';

export default function SalesPage({
  salesOrders,
  inventory,
  customers,
  invoices,
  onGenerateIRN,
  onAddSO,
  addAuditLog,
  language = 'en',
  warehouses,
  ewayBills = [],
  currentUser,
  onGenerateEwb,
  onUpdateEwbVehicle,
  onCancelEwb,
  ewbSettings = DEFAULT_EWAY_BILL_SETTINGS,
  taxSettings,
  onUpdateSOStatus,
  payments = [],
  now,
  deliveryFollowUpDays = 7
}: {
  salesOrders: SalesOrder[];
  inventory: InventoryItem[];
  customers: Customer[];
  invoices: Invoice[];
  payments?: Payment[];
  now?: Date;
  deliveryFollowUpDays?: number;
  onGenerateIRN: (invoiceId: string) => void;
  onAddSO: (so: SalesOrder) => void;
  addAuditLog?: AuditLogWriter;
  language?: Language;
  warehouses?: Warehouse[];
  ewayBills?: EwayBill[];
  currentUser?: Staff;
  onGenerateEwb?: (invoice: Invoice, order: SalesOrder, payload: EwayBillGeneratePayload) => Promise<void>;
  onUpdateEwbVehicle?: (ewbNo: string, payload: EwayBillVehicleUpdatePayload) => Promise<void>;
  onCancelEwb?: (ewbNo: string, payload: EwayBillCancelPayload) => Promise<void>;
  ewbSettings?: EwayBillSettings;
  taxSettings?: TaxSettings;
  onUpdateSOStatus?: (soId: string, status: SalesOrder['status']) => void;
}) {
  const effectiveNow = now ?? AppClock.getCurrentDate();
  const [open, setOpen] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [formData, setFormData] = useState({ customerId: '', itemId: '', quantity: '', rate: '' });

  const selectedItem = inventory.find(i => i.id === formData.itemId);
  const availableStock = selectedItem ? selectedItem.currentStock : 0;
  const requestedQty = Number(formData.quantity) || 0;
  const isOverStock = formData.itemId ? requestedQty > availableStock : false;

  const filteredSalesOrders = useMemo(() => {
    return salesOrders.filter(so => {
      if (filterStatus === 'all') return true;
      if (filterStatus === 'ewb_missing') {
        const inv = invoices.find(i => i.orderId === so.id);
        const cust = customers.find(c => c.id === so.customerId);
        const defaultWh = warehouses?.[0];
        const app = determineEwbApplicability({
          documentType: 'sales_invoice',
          fromStateCode: defaultWh?.stateCode || '27',
          toStateCode: cust?.stateCode || '27',
          fromGstin: defaultWh?.gstin,
          toGstin: cust?.gstin,
          consignmentValue: so.totalAmount
        });
        const hasEwb = ewayBills?.some(b => (b.documentRefId === inv?.id || b.documentRefId === so.id) && b.status === 'ACT');
        return so.status === 'pending' && app.requirement === 'Required' && !hasEwb;
      }
      return so.status === filterStatus;
    });
  }, [salesOrders, filterStatus, invoices, customers, warehouses, ewayBills]);

  const createSOGate = useActionGate(currentUser, 'createSalesOrder', language);
  const scanToSellGate = useActionGate(currentUser, 'scanToSell', language);
  const shipOrderGate = useActionGate(currentUser, 'shipSalesOrder', language);
  const canCreateSO = createSOGate.allowed;
  const canShipOrder = shipOrderGate.allowed;
  const soTooltip = createSOGate.reason;
  const shipTooltip = shipOrderGate.reason;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardAction({ user: currentUser, action: 'createSalesOrder', addAuditLog, language })) return;
    if (!formData.itemId || !formData.customerId) return;

    const validation = validateSaleQuantity(availableStock, requestedQty);
    if (!validation.valid) {
      notify({
        variant: 'error',
        messageKey: 'toast.sales.saleBlocked',
        params: {
          error: validation.error || 'Requested quantity exceeds stock',
          available: availableStock,
          unit: selectedItem?.unit || 'units'
        }
      });
      return;
    }

    const customer = customers.find(c => c.id === formData.customerId);
    const total = requestedQty * Number(formData.rate);
    const soId = `SO-${AppClock.getCurrentDate().getTime()}`;
    onAddSO({
      id: soId,
      customerId: formData.customerId,
      customerName: customer?.name || 'Walk-in Customer',
      date: AppClock.getCurrentDateString(),
      status: 'pending',
      items: [{ itemId: formData.itemId, quantity: requestedQty, rate: Number(formData.rate) }],
      totalAmount: total
    });
    setOpen(false);
    setFormData({ customerId: '', itemId: '', quantity: '', rate: '' });
  };

  const handleBarcodeScan = (scannedItem: InventoryItem) => {
    if (!guardAction({ user: currentUser, action: 'scanToSell', addAuditLog, language })) return;
    setFormData({
      ...formData,
      itemId: scannedItem.id,
      rate: '100'
    });
    setOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-end gap-3">
        {scanToSellGate.allowed ? (
          <ScannerDialog
            inventory={inventory}
            onScan={handleBarcodeScan}
            trigger={<Button variant="outline" className="rounded-xl border-dashed border-2 hover:border-indigo-400 hover:bg-indigo-50 font-bold"><Scan className="mr-2 h-4 w-4" /> {language === 'ta' ? 'விற்பனை செய்ய ஸ்கேன் செய்க' : 'Scan to Sell'}</Button>}
          />
        ) : (
          <div className="relative group inline-block" title={scanToSellGate.reason}>
            <Button variant="outline" disabled className="rounded-xl border-dashed border-2 opacity-60 cursor-not-allowed font-bold">
              <Scan className="mr-2 h-4 w-4" /> {language === 'ta' ? 'விற்பனை செய்ய ஸ்கேன் செய்க' : 'Scan to Sell'}
            </Button>
            <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
              {scanToSellGate.reason}
            </div>
          </div>
        )}
        {canCreateSO ? (
          <Button onClick={() => setOpen(true)} className="bg-indigo-600 text-white rounded-xl font-bold">
            <Plus className="mr-2 h-4 w-4" /> {language === 'ta' ? 'புதிய விற்பனை ஆணை' : 'New Sales Order'}
          </Button>
        ) : (
          <div className="relative group inline-block" title={soTooltip}>
            <Button disabled className="bg-indigo-600 opacity-60 cursor-not-allowed text-white rounded-xl font-bold">
              <Plus className="mr-2 h-4 w-4" /> {language === 'ta' ? 'புதிய விற்பனை ஆணை' : 'New Sales Order'}
            </Button>
            <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
              {soTooltip}
            </div>
          </div>
        )}
      </div>

      <Card className="shadow-sm border-gray-200">
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle>{tText('Sales Orders', language)}</CardTitle>
          <div className="flex items-center gap-2">
            <select
              className="text-xs border border-slate-200 rounded-xl bg-white font-bold px-3 py-1 text-slate-600 cursor-pointer h-8"
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value)}
            >
              <option value="all">All Orders ({salesOrders.length})</option>
              <option value="pending">Pending</option>
              <option value="shipped">Shipped</option>
              <option value="delivered">Delivered</option>
              <option value="ewb_missing">⚠️ {language === 'ta' ? 'தேவைப்படும் ஆனால் விடுபட்டவை' : 'Required and missing (E-Way Bill)'}</option>
            </select>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tText('SO #', language)}</TableHead>
                <TableHead>{language === 'ta' ? 'வாடிக்கையாளர்' : 'Customer'}</TableHead>
                <TableHead>{tText('Date', language)}</TableHead>
                <TableHead>{tText('Total', language)}</TableHead>
                <TableHead>{tText('Status', language)}</TableHead>
                <TableHead className="text-right">{tText('Actions', language)}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredSalesOrders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-slate-400 text-xs">
                    No sales orders found matching selected filter.
                  </TableCell>
                </TableRow>
              ) : (
                filteredSalesOrders.map(so => {
                  const inv = invoices.find(i => i.orderId === so.id);
                  const cust = customers.find(c => c.id === so.customerId);
                  const hasEwb = ewayBills?.some(b => (b.documentRefId === inv?.id || b.documentRefId === so.id) && b.status === 'ACT');
                  const defaultWh = warehouses?.[0];
                  const app = determineEwbApplicability({
                    documentType: 'sales_invoice',
                    fromStateCode: defaultWh?.stateCode || '27',
                    toStateCode: cust?.stateCode || '27',
                    fromGstin: defaultWh?.gstin,
                    toGstin: cust?.gstin,
                    consignmentValue: so.totalAmount
                  });

                  const followUp = deliveryFollowUp(so, effectiveNow, deliveryFollowUpDays);

                  return (
                    <TableRow key={so.id}>
                      <TableCell className="font-bold">{so.id}</TableCell>
                      <TableCell>{so.customerName}</TableCell>
                      <TableCell>{so.date}</TableCell>
                      <TableCell>₹{so.totalAmount.toLocaleString()}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge className="bg-blue-100 text-blue-700 capitalize">{so.status}</Badge>
                          {followUp.needsFollowUp && followUp.chipLabel && (
                            <Badge className="bg-amber-50 text-amber-900 border border-amber-300 text-[9px] font-bold">
                              {followUp.chipLabel}
                            </Badge>
                          )}
                          {hasEwb && (
                            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[9px] font-bold">
                              EWB Active
                            </Badge>
                          )}
                          {!hasEwb && app.requirement === 'Required' && so.status === 'pending' && (
                            <Badge className="bg-amber-50 text-amber-700 border-amber-200 text-[9px] font-bold animate-pulse">
                              EWB Missing
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {so.status === 'pending' && (
                            canShipOrder ? (
                              <Button
                                size="xs"
                                className="h-7 text-[10px] font-black bg-amber-500 hover:bg-amber-600 text-white rounded-lg flex items-center gap-1"
                                onClick={() => {
                                  if (app.requirement === 'Required' && !hasEwb) {
                                    notify({
                                      variant: 'warning',
                                      sticky: true,
                                      messageKey: 'toast.sales.statutoryEwbWarning',
                                      params: { amount: so.totalAmount.toLocaleString('en-IN') }
                                    });
                                  }
                                  if (onUpdateSOStatus) {
                                    onUpdateSOStatus(so.id, 'shipped');
                                  }
                                }}
                              >
                                <Truck size={10} /> {language === 'ta' ? 'அனுப்பப்பட்டது' : 'Mark Shipped'}
                              </Button>
                            ) : (
                              <div className="relative group inline-block" title={shipTooltip}>
                                <Button
                                  size="xs"
                                  disabled
                                  className="h-7 text-[10px] font-black bg-slate-200 text-slate-400 rounded-lg flex items-center gap-1 cursor-not-allowed opacity-60"
                                >
                                  <Truck size={10} /> {language === 'ta' ? 'அனுப்பப்பட்டது' : 'Mark Shipped'}
                                </Button>
                              </div>
                            )
                          )}

                          {so.status === 'shipped' && (
                            canShipOrder ? (
                              <Button
                                size="xs"
                                className="h-7 text-[10px] font-black bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg flex items-center gap-1"
                                onClick={() => onUpdateSOStatus && onUpdateSOStatus(so.id, 'delivered')}
                              >
                                <CheckCircle2 size={10} /> Mark Delivered
                              </Button>
                            ) : (
                              <div className="relative group inline-block" title={shipTooltip}>
                                <Button
                                  size="xs"
                                  disabled
                                  className="h-7 text-[10px] font-black bg-slate-200 text-slate-400 rounded-lg flex items-center gap-1 cursor-not-allowed opacity-60"
                                >
                                  <CheckCircle2 size={10} /> Mark Delivered
                                </Button>
                              </div>
                            )
                          )}

                          <ViewInvoiceDialog
                            trigger={<Button variant="ghost" size="sm" className="text-indigo-600 font-bold"><FileText className="w-4 h-4 mr-1" /> {language === 'ta' ? 'காண்க' : 'View'}</Button>}
                            invoice={inv}
                            order={so}
                            customer={cust}
                            inventory={inventory}
                            payments={payments}
                            now={effectiveNow}
                            deliveryFollowUpDays={deliveryFollowUpDays}
                            onGenerateIRN={onGenerateIRN}
                            warehouses={warehouses}
                            ewayBills={ewayBills}
                            currentUser={currentUser}
                            language={language}
                            ewbSettings={ewbSettings}
                            taxSettings={taxSettings}
                            onGenerateEwb={onGenerateEwb}
                            onUpdateEwbVehicle={onUpdateEwbVehicle}
                            onCancelEwb={onCancelEwb}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form onSubmit={handleSubmit}>
            <DialogHeader><DialogTitle>New Sales Order</DialogTitle></DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Customer</Label>
                <select
                  className="w-full flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={formData.customerId}
                  onChange={e => setFormData({ ...formData, customerId: e.target.value })}
                  required
                >
                  <option value="">-- Select Customer --</option>
                  {customers.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label>Item</Label>
                <select className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm" value={formData.itemId} onChange={e => setFormData({ ...formData, itemId: e.target.value })} required>
                  <option value="">-- Select Item --</option>
                  {inventory.map(i => <option key={i.id} value={i.id}>{i.name} (Stock: {i.currentStock} {i.unit})</option>)}
                </select>
              </div>

              {selectedItem && (
                <div className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                  <span className="text-slate-600 font-medium">Available On-Hand Stock:</span>
                  <Badge className={availableStock > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}>
                    {availableStock} {selectedItem.unit}
                  </Badge>
                </div>
              )}

              {isOverStock && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-semibold">
                  ⚠️ Requested quantity ({requestedQty}) exceeds available stock ({availableStock} {selectedItem?.unit}). Overselling is prohibited.
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Quantity</Label>
                  <Input
                    type="number"
                    min="1"
                    max={availableStock > 0 ? availableStock : undefined}
                    value={formData.quantity}
                    onChange={e => setFormData({ ...formData, quantity: e.target.value })}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label>Rate (₹)</Label>
                  <Input
                    type="number"
                    value={formData.rate}
                    onChange={e => setFormData({ ...formData, rate: e.target.value })}
                    required
                  />
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button
                type="submit"
                disabled={isOverStock || availableStock <= 0}
                className="w-full bg-indigo-600 text-white font-bold disabled:opacity-50"
              >
                Create SO & Invoice
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
