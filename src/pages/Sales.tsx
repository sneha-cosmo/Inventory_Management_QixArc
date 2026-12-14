import React, { useState, useMemo, useRef } from 'react';
import { Scan, Plus, Truck, FileText, CheckCircle2, Layers3 } from 'lucide-react';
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
import { ScannerDialog, ScannedCartEntry } from '../components/shared/ScannerDialog';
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
import { Language, LOCALES, tText } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { deliveryFollowUp } from '../rules/derived';
import { validateSaleQuantity } from '../rules/stock';
import { determineEwbApplicability, DEFAULT_EWAY_BILL_SETTINGS } from '../rules/ewayBill';
import { guardAction, AuditLogWriter } from '../rules/permissions';
import { TaxSettings } from '../rules/tax';
import { useActionGate } from '../hooks/useInventoryStore';
import { useWedgeScanner } from '../hooks/useWedgeScanner';
import { resolveItem } from '../rules/scanParsing';
import { notify } from '../utils/toastBus';
import type { PersistedSalesDraft, SalesDraftInput } from '../rules/stockAllocation/salesDrafts';
import type { AllocationScope } from '../rules/stockAllocation/drawerView';
import type { SalesAllocationCommand } from '../services/stockAllocationTransactions';

export default function SalesPage({
  salesOrders,
  inventory,
  customers,
  invoices,
  onGenerateIRN,
  onOpenPaymentReminder,
  onAddNewItem,
  onAddSO,
  savedDraft,
  recordedOrderIds,
  onStockAllocation,
  onSalesDraftCommand,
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
  onOpenPaymentReminder?: (customerId: string, invoiceIds: string[]) => { url: string } | null;
  onAddNewItem?: (barcode: string) => void;
  onAddSO: (so: SalesOrder) => boolean | undefined;
  savedDraft?: PersistedSalesDraft;
  recordedOrderIds?: ReadonlySet<string>;
  onStockAllocation?: (scope: AllocationScope, trigger: HTMLElement) => void;
  onSalesDraftCommand?: (command: SalesAllocationCommand, operationId: string) => Promise<boolean>;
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
  const [formData, setFormData] = useState(() => {
    const line = savedDraft?.lines.length === 1 ? savedDraft.lines[0] : undefined;
    return { customerId: savedDraft?.customerId ?? '', itemId: line?.itemId ?? '',
      quantity: line ? String(line.quantity) : '', rate: line ? String(line.rate) : '' };
  });
  const [scannedCart, setScannedCart] = useState<SalesOrder['items']>(() =>
    savedDraft && savedDraft.lines.length > 1 ? [...savedDraft.lines] : []);
  const [posting, setPosting] = useState(false);
  const draftBusy = useRef(false);

  const selectedItem = inventory.find(i => i.id === formData.itemId);
  const availableStock = selectedItem ? selectedItem.currentStock : 0;
  const requestedQty = Number(formData.quantity) || 0;
  const isOverStock = formData.itemId ? requestedQty > availableStock : false;
  const isCartOverStock = scannedCart.some(line => {
    const invItem = inventory.find(i => i.id === line.itemId);
    return !invItem || line.quantity > invItem.currentStock || invItem.currentStock <= 0;
  });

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

  const orderItems = scannedCart.length > 0 ? scannedCart : formData.itemId && formData.rate !== ''
    ? [{ itemId: formData.itemId, quantity: requestedQty, rate: Number(formData.rate) }] : [];
  const draftReady = !!formData.customerId && orderItems.length > 0 &&
    orderItems.every(line => line.quantity > 0 && Number.isFinite(line.quantity) && Number.isFinite(line.rate) && line.rate >= 0);

  const draftInput = (): SalesDraftInput => {
    const availableLines = [...(savedDraft?.lines ?? [])];
    return {
      id: savedDraft?.id ?? crypto.randomUUID(), customerId: formData.customerId,
      lines: orderItems.map(({ itemId, quantity, rate }) => {
        const matchIndex = availableLines.findIndex(line => line.itemId === itemId);
        const existing = matchIndex >= 0 ? availableLines.splice(matchIndex, 1)[0] : undefined;
        return { id: existing?.id ?? crypto.randomUUID(), itemId, quantity, rate,
          ...(existing?.warehouseId ? { warehouseId: existing.warehouseId } : {}) };
      })
    };
  };

  const runDraftCommand = async (command: SalesAllocationCommand): Promise<boolean> => {
    if (draftBusy.current || !onSalesDraftCommand) return false;
    draftBusy.current = true;
    setPosting(true);
    try {
      return await onSalesDraftCommand(command, crypto.randomUUID());
    } finally {
      draftBusy.current = false;
      setPosting(false);
    }
  };

  const resetSaleForm = () => {
    setScannedCart([]);
    setFormData({ customerId: '', itemId: '', quantity: '', rate: '' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardAction({ user: currentUser, action: 'createSalesOrder', addAuditLog, language })) return;
    if (!formData.customerId) return;


    if (orderItems.length === 0) return;

    for (const line of orderItems) {
      const invItem = inventory.find(i => i.id === line.itemId);
      const stock = invItem ? invItem.currentStock : 0;
      const validation = validateSaleQuantity(stock, line.quantity);
      if (!validation.valid) {
        notify({
          variant: 'error',
          messageKey: 'toast.sales.saleBlocked',
          params: {
            error: validation.error || 'Requested quantity exceeds stock',
            available: stock,
            unit: invItem?.unit || 'units'
          }
        });
        return;
      }
    }

    const customer = customers.find(c => c.id === formData.customerId);
    const total = orderItems.reduce((sum, l) => sum + l.quantity * l.rate, 0);
    const soId = `SO-${AppClock.getCurrentDate().getTime()}`;
    const created = savedDraft && onSalesDraftCommand
      ? await runDraftCommand({ kind: 'createOrder', draftId: savedDraft.id, draft: draftInput() })
      : onAddSO({
      id: soId,
      customerId: formData.customerId,
      customerName: customer?.name || 'Walk-in Customer',
      date: AppClock.getCurrentDateString(),
      status: 'pending',
      items: orderItems,
      totalAmount: total
    });
    if (!created) return;
    setOpen(false);
    resetSaleForm();
  };

  const addItemToScannedCart = (scannedItem: InventoryItem): number => {
    let nextQty = 1;
    setScannedCart(prev => {
      const existing = prev.find(line => line.itemId === scannedItem.id);
      if (existing) {
        nextQty = existing.quantity + 1;
        return prev.map(line =>
          line.itemId === scannedItem.id ? { ...line, quantity: line.quantity + 1 } : line
        );
      }
      return [...prev, { itemId: scannedItem.id, quantity: 1, rate: 100 }];
    });
    return nextQty;
  };

  const handleBarcodeScan = (scannedItem: InventoryItem) => {
    if (!guardAction({ user: currentUser, action: 'scanToSell', addAuditLog, language })) return;
    setFormData(prev => ({
      ...prev,
      itemId: scannedItem.id,
      quantity: prev.itemId === scannedItem.id ? String((Number(prev.quantity) || 0) + 1) : '1',
      rate: prev.rate || '100'
    }));
    setOpen(true);
  };

  const handleApplyContinuousCart = (entries: ScannedCartEntry[]) => {
    if (!guardAction({ user: currentUser, action: 'scanToSell', addAuditLog, language })) return;
    if (entries.length === 0) return;
    setScannedCart(prev => {
      const next = [...prev];
      for (const entry of entries) {
        const idx = next.findIndex(line => line.itemId === entry.item.id);
        if (idx >= 0) {
          next[idx] = { ...next[idx], quantity: next[idx].quantity + entry.quantity };
        } else {
          next.push({ itemId: entry.item.id, quantity: entry.quantity, rate: 100 });
        }
      }
      return next;
    });
    setOpen(true);
  };

  // Global USB / Bluetooth keyboard-wedge support on Sales page without opening ScannerDialog
  useWedgeScanner({
    enabled: scanToSellGate.allowed,
    onScan: rawCode => {
      const resolved = resolveItem(rawCode, inventory);
      if ('item' in resolved) {
        if (!guardAction({ user: currentUser, action: 'scanToSell', addAuditLog, language })) return;
        const qty = addItemToScannedCart(resolved.item);
        setOpen(true);
        notify({
          variant: 'success',
          messageKey: 'toast.scanner.wedgeAdded',
          params: { itemName: resolved.item.name, qty }
        });
        return;
      }
      if ('ambiguous' in resolved) {
        notify({
          variant: 'warning',
          messageKey: 'toast.scanner.wedgeAmbiguous',
          params: { code: rawCode.trim() }
        });
        return;
      }
      if (resolved.normalizedCode) {
        notify({
          variant: 'warning',
          messageKey: 'toast.scanner.wedgeNotFound',
          params: { code: resolved.normalizedCode }
        });
      }
    }
  });

  return (
    <div className="space-y-6">
      <div className="inv-operation-bar justify-end">
        {scanToSellGate.allowed ? (
          <ScannerDialog
            inventory={inventory}
            onScan={handleBarcodeScan}
            language={language}
            currentUser={currentUser}
            allowContinuousToggle
            onAddNewItem={onAddNewItem}
            onApplyCart={handleApplyContinuousCart}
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
        {savedDraft && onStockAllocation && (
          <Button type="button" variant="outline"
            onClick={event => onStockAllocation({ kind: 'draft', id: savedDraft.id }, event.currentTarget)}>
            <Layers3 size={16} aria-hidden="true" /> {LOCALES[language]['stockAllocation.manage']}
          </Button>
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

      <Card className="inv-register">
        <CardHeader className="flex flex-wrap items-center justify-between pb-3">
          <CardTitle>{tText('Sales Orders', language)}</CardTitle>
          <div className="flex items-center gap-2">
            <select
              className="inv-register-filter text-xs border border-slate-200 rounded-xl bg-white font-bold px-3 py-1 text-slate-600 cursor-pointer h-8"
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
                          {recordedOrderIds?.has(so.id) && (
                            <Badge variant="outline" className="border-indigo-200 text-indigo-800">
                              {LOCALES[language]['stockAllocation.recorded']}
                            </Badge>
                          )}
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

                          {onStockAllocation && (
                            <Button type="button" variant="outline" size="icon"
                              aria-label={LOCALES[language]['stockAllocation.title'] + ' · ' + so.id}
                              title={LOCALES[language]['stockAllocation.title']}
                              onClick={event => onStockAllocation({ kind: 'order', id: so.id }, event.currentTarget)}>
                              <Layers3 size={16} aria-hidden="true" />
                            </Button>
                          )}
                          <ViewInvoiceDialog
                            trigger={<Button variant="ghost" size="sm" className="text-indigo-600 font-bold"><FileText className="w-4 h-4 mr-1" /> {language === 'ta' ? 'காண்க' : 'View'}</Button>}
                            invoice={inv}
                            order={so}
                            customer={cust}
                            inventory={inventory}
                            invoices={invoices}
                            salesOrders={salesOrders}
                            payments={payments}
                            now={effectiveNow}
                            deliveryFollowUpDays={deliveryFollowUpDays}
                            onGenerateIRN={onGenerateIRN}
                            onOpenPaymentReminder={onOpenPaymentReminder}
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

      <Dialog open={open} onOpenChange={value => { if (!draftBusy.current) setOpen(value); }}>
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
              {scannedCart.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <Label>Scanned Items ({scannedCart.reduce((s, l) => s + l.quantity, 0)})</Label>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => setScannedCart([])}
                      className="text-xs text-slate-500 hover:text-rose-600"
                    >
                      Switch to single item
                    </Button>
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                    {scannedCart.map(line => {
                      const invItem = inventory.find(i => i.id === line.itemId);
                      const stock = invItem?.currentStock ?? 0;
                      const exceeds = line.quantity > stock;
                      return (
                        <div
                          key={line.itemId}
                          className={`p-2.5 rounded-xl border text-xs space-y-2 ${
                            exceeds ? 'bg-red-50 border-red-200' : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 truncate">
                              {invItem?.name || line.itemId}
                            </span>
                            <span className="text-[10px] text-slate-500 shrink-0">
                              Stock: {stock} {invItem?.unit}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 items-center">
                            <Input
                              type="number"
                              min="1"
                              value={line.quantity}
                              onChange={e => {
                                const qty = Math.max(1, Number(e.target.value) || 1);
                                setScannedCart(prev =>
                                  prev.map(l => (l.itemId === line.itemId ? { ...l, quantity: qty } : l))
                                );
                              }}
                              aria-label="Quantity"
                              className="h-8 text-xs"
                            />
                            <Input
                              type="number"
                              min="0"
                              value={line.rate}
                              onChange={e => {
                                const rate = Math.max(0, Number(e.target.value) || 0);
                                setScannedCart(prev =>
                                  prev.map(l => (l.itemId === line.itemId ? { ...l, rate } : l))
                                );
                              }}
                              aria-label="Rate"
                              className="h-8 text-xs"
                            />
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() =>
                                setScannedCart(prev => prev.filter(l => l.itemId !== line.itemId))
                              }
                            >
                              Remove
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <>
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
                </>
              )}
            </div>
            <DialogFooter className="flex-wrap">
              {onSalesDraftCommand && (
                <Button type="button" variant="outline" disabled={posting || !draftReady} onClick={async () => {
                  if (await runDraftCommand({ kind: 'saveDraft', draft: draftInput() })) setOpen(false);
                }}>
                  {LOCALES[language]['stockAllocation.saveDraft']}
                </Button>
              )}
              {savedDraft && onSalesDraftCommand && (
                <Button type="button" variant="outline" disabled={posting} onClick={async () => {
                  if (await runDraftCommand({ kind: 'cancelDraft', draftId: savedDraft.id })) {
                    resetSaleForm();
                    setOpen(false);
                  }
                }}>
                  {LOCALES[language]['stockAllocation.discardDraft']}
                </Button>
              )}
              <Button
                type="submit"
                disabled={posting || (scannedCart.length > 0 ? isCartOverStock : isOverStock || availableStock <= 0)}
                className="w-full bg-indigo-600 text-white font-bold disabled:opacity-50 sm:w-auto"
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
