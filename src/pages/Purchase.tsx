import React, { useState, useEffect } from 'react';
import { Plus, Truck, CheckCircle2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { AuditLog, Category, InventoryItem, Invoice, PurchaseOrder, SalesOrder, Staff, Supplier, Warehouse } from '../types';
import ReplenishmentPlanner, { type CreatePlannerDrafts } from '../components/ReplenishmentPlanner';
import ThreeWayMatching from '../components/ThreeWayMatching';
import SupplierPerformance from '../components/SupplierPerformance';
import { canViewSupplierPerformance } from '../rules/supplierPerformance';
import { canViewThreeWayMatch, type MatchAudit } from '../rules/threeWayMatching';
import { Language, tText } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { purchaseOrderLateness } from '../rules/derived';
import { useActionGate } from '../hooks/useInventoryStore';
import { notify } from '../utils/toastBus';

export default function PurchasePage({
  purchaseOrders,
  salesOrders = [],
  categories,
  auditLogs,
  invoices,
  onAuditThreeWayMatch,
  onCreatePlannerDrafts,
  suppliers,
  inventory,
  warehouses,
  onAddPO,
  onAddSupplier,
  onReceivePO,
  language = 'en',
  preloadedPOItem,
  onClearPreloadedPO,
  currentUser,
  now,
  searchQuery = '',
  onClearSearch
}: {
  purchaseOrders: PurchaseOrder[];
  salesOrders?: SalesOrder[];
  categories?: Category[];
  auditLogs?: AuditLog[];
  invoices?: Invoice[];
  onAuditThreeWayMatch?: MatchAudit;
  onCreatePlannerDrafts?: CreatePlannerDrafts;
  suppliers: Supplier[];
  inventory: InventoryItem[];
  warehouses: Warehouse[];
  onAddPO: (po: PurchaseOrder) => void;
  onAddSupplier: (s: Supplier) => void;
  onReceivePO?: (poId: string, receivedQty: number, destinationWarehouseId: string, batchNumber?: string, expiryDate?: string) => void;
  language?: Language;
  preloadedPOItem?: { itemId: string; quantity: number } | null;
  onClearPreloadedPO?: () => void;
  currentUser?: Staff;
  now?: Date;
  searchQuery?: string;
  onClearSearch?: () => void;
}) {
  const effectiveNow = now ?? AppClock.getCurrentDate();
  const [openPO, setOpenPO] = useState(false);
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [matchingOpen, setMatchingOpen] = useState(false);
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const [invoiceOrder, setInvoiceOrder] = useState<string>();
  const [focusedSupplier, setFocusedSupplier] = useState<string>();
  const performanceAvailable = canViewSupplierPerformance(currentUser);
  const [focusedPurchase, setFocusedPurchase] = useState<string>();
  const matchingAvailable = invoices !== undefined && canViewThreeWayMatch(currentUser);
  const [openSup, setOpenSup] = useState(false);
  const createPOGate = useActionGate(currentUser, 'createPurchaseOrder', language);
  const supplierGate = useActionGate(currentUser, 'createSupplier', language);
  const receivePOGate = useActionGate(currentUser, 'receivePurchaseOrder', language);
  const canCreatePO = createPOGate.allowed;
  const canManageSuppliers = supplierGate.allowed;
  const canReceive = receivePOGate.allowed;
  const poTooltip = createPOGate.reason;
  const supTooltip = supplierGate.reason;
  const rcvTooltip = receivePOGate.reason;

  const [receivingPO, setReceivingPO] = useState<PurchaseOrder | null>(null);
  const [receiveData, setReceiveData] = useState({
    quantity: '',
    warehouseId: warehouses[0]?.id || '',
    batchNumber: '',
    expiryDate: ''
  });
  const [poData, setPoData] = useState({ supplierId: '', itemId: '', quantity: '', rate: '', expectedDate: '' });
  const [supData, setSupData] = useState({ name: '', contact: '', email: '', category: '' });

  useEffect(() => {
    if (preloadedPOItem?.itemId) {
      if (canCreatePO) {
        const targetItem = inventory.find(i => i.id === preloadedPOItem.itemId);
        const supplier = suppliers.find(s => s.category === targetItem?.categoryId) || suppliers[0];
        setPoData({
          supplierId: supplier ? supplier.id : '',
          itemId: preloadedPOItem.itemId,
          quantity: String(preloadedPOItem.quantity || 100),
          rate: '50',
          expectedDate: AppClock.offsetDaysString(targetItem?.leadTime || 7)
        });
        setPlannerOpen(false);
        setMatchingOpen(false);
        setPerformanceOpen(false);
        setOpenPO(true);
      }
      if (onClearPreloadedPO) {
        onClearPreloadedPO();
      }
    }
  }, [preloadedPOItem, inventory, suppliers, onClearPreloadedPO, canCreatePO]);

  const handlePOSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreatePO) return;
    const total = Number(poData.quantity) * Number(poData.rate);
    onAddPO({
      id: `PO-${AppClock.getCurrentDate().getTime()}`,
      supplierId: poData.supplierId,
      date: AppClock.getCurrentDateString(),
      expectedDate: poData.expectedDate || undefined,
      status: 'pending',
      items: [{ itemId: poData.itemId, quantity: Number(poData.quantity), rate: Number(poData.rate), receivedQuantity: 0 }],
      totalAmount: total
    });
    setOpenPO(false);
    setPoData({ supplierId: '', itemId: '', quantity: '', rate: '', expectedDate: '' });
  };

  const openReceiveModal = (po: PurchaseOrder) => {
    const item = po.items[0];
    const itemObj = inventory.find(i => i.id === item?.itemId);
    const ordered = item?.quantity || 0;
    const alreadyReceived = item?.receivedQuantity || 0;
    const remaining = Math.max(0, ordered - alreadyReceived);

    const defaultExpiry = AppClock.offsetDaysString(365);

    setReceivingPO(po);
    setReceiveData({
      quantity: String(remaining || 1),
      warehouseId: po.destinationWarehouseId || warehouses[0]?.id || 'wh-1',
      batchNumber: `LOT-${po.id.replace('PO-', '')}-${itemObj?.sku?.split('-')[0] || 'GEN'}`,
      expiryDate: defaultExpiry
    });
  };

  const handleReceiveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canReceive) return;
    if (!receivingPO || !onReceivePO) return;
    const qty = Number(receiveData.quantity);
    if (qty <= 0) {
      notify({ variant: 'error', messageKey: 'toast.purchase.invalidReceiveQty' });
      return;
    }
    onReceivePO(receivingPO.id, qty, receiveData.warehouseId, receiveData.batchNumber, receiveData.expiryDate);
    setReceivingPO(null);
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredPurchaseOrders = focusedPurchase ? purchaseOrders.filter(po => po.id === focusedPurchase) : normalizedSearch
    ? purchaseOrders.filter(po => {
        if (po.id.toLowerCase().includes(normalizedSearch)) return true;
        const supplierName = suppliers.find(s => s.id === po.supplierId)?.name || '';
        if (supplierName.toLowerCase().includes(normalizedSearch)) return true;
        return po.items.some(line => {
          const itemObj = inventory.find(i => i.id === line.itemId);
          return Boolean(
            itemObj &&
              (itemObj.name.toLowerCase().includes(normalizedSearch) ||
                itemObj.sku.toLowerCase().includes(normalizedSearch))
          );
        });
      })
    : purchaseOrders;

  const openPurchaseRecord = (id: string) => {
    onClearSearch?.();
    setFocusedPurchase(id);
    setMatchingOpen(false);
    setPerformanceOpen(false);
  };

  if (performanceOpen && performanceAvailable) {
    return <SupplierPerformance suppliers={suppliers} orders={purchaseOrders} invoices={invoices ?? []}
      inventory={inventory} auditLogs={auditLogs ?? []} now={effectiveNow} user={currentUser}
      onBack={() => setPerformanceOpen(false)} onOpenOrder={openPurchaseRecord}
      onOpenInvoices={id => { setInvoiceOrder(id); setPerformanceOpen(false); setMatchingOpen(true); }}
      onOpenSupplier={canManageSuppliers ? id => {
        setFocusedSupplier(id);
        setPerformanceOpen(false);
        setOpenSup(true);
      } : undefined} />;
  }

  if (matchingOpen && matchingAvailable && invoices) {
    return <ThreeWayMatching orders={purchaseOrders} invoices={invoices} suppliers={suppliers} inventory={inventory}
      auditLogs={auditLogs ?? []} user={currentUser} onAudit={onAuditThreeWayMatch}
      onBack={() => setMatchingOpen(false)} initialInvoiceOrder={invoiceOrder}
      onOpenPurchase={openPurchaseRecord} />;
  }

  if (plannerOpen && onCreatePlannerDrafts) {
    return <ReplenishmentPlanner
      inventory={inventory}
      suppliers={suppliers}
      purchaseOrders={purchaseOrders}
      salesOrders={salesOrders}
      categories={categories}
      auditLogs={auditLogs}
      now={effectiveNow}
      canCreate={canCreatePO}
      createReason={poTooltip}
      onCreateDrafts={onCreatePlannerDrafts}
      onBack={() => setPlannerOpen(false)}
    />;
  }

  return (
    <div className="space-y-6">
      <div className="inv-operation-bar">
        <div>
          {(focusedPurchase || searchQuery) && (
            <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-100 px-4 py-2 rounded-xl">
              <span className="text-sm font-medium text-indigo-700">
                {language === 'ta' ? 'வடிகட்டப்பட்டது:' : 'Filtering by:'}{' '}
                <span className="font-bold">{focusedPurchase || searchQuery}</span>
              </span>
              {(focusedPurchase || onClearSearch) && (
                <button
                  type="button"
                  onClick={focusedPurchase ? () => setFocusedPurchase(undefined) : onClearSearch}
                  aria-label="Clear search filter"
                  className="text-indigo-500 hover:text-indigo-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 ml-auto">
        {matchingAvailable && (
          <Button type="button" variant="outline" onClick={() => { setInvoiceOrder(undefined); setMatchingOpen(true); }}>Three-Way Matching</Button>
        )}
        {performanceAvailable && (
          <Button type="button" variant="outline" onClick={() => setPerformanceOpen(true)}>Supplier Performance</Button>
        )}
        {onCreatePlannerDrafts && (
          <Button type="button" variant="outline" onClick={() => setPlannerOpen(true)}>
            Replenishment Planner
          </Button>
        )}
        {canManageSuppliers ? (
          <Button variant="outline" onClick={() => { setFocusedSupplier(undefined); setOpenSup(true); }} className="rounded-xl font-bold">
            {language === 'ta' ? 'முன்னோடி சப்ளையர்கள்' : 'Manage Suppliers'}
          </Button>
        ) : (
          <div className="relative group inline-block" title={supTooltip}>
            <Button variant="outline" disabled className="rounded-xl font-bold border-slate-200 text-slate-400 cursor-not-allowed opacity-60">
              {language === 'ta' ? 'முன்னோடி சப்ளையர்கள்' : 'Manage Suppliers'}
            </Button>
            <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
              {supTooltip}
            </div>
          </div>
        )}

        {canCreatePO ? (
          <Button onClick={() => setOpenPO(true)} className="bg-indigo-600 text-white rounded-xl font-bold">
            <Plus className="mr-2 h-4 w-4" /> {language === 'ta' ? 'ஆணை உருவாக்கு' : 'Create PO'}
          </Button>
        ) : (
          <div className="relative group inline-block" title={poTooltip}>
            <Button disabled className="bg-indigo-600 opacity-60 cursor-not-allowed text-white rounded-xl font-bold">
              <Plus className="mr-2 h-4 w-4" /> {language === 'ta' ? 'ஆணை உருவாக்கு' : 'Create PO'}
            </Button>
            <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
              {poTooltip}
            </div>
          </div>
        )}
        </div>
      </div>

      <Card className="inv-register">
        <CardHeader><CardTitle>{tText('Purchase Orders', language)}</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tText('PO #', language)}</TableHead>
                <TableHead>{language === 'ta' ? 'வழங்குநர்' : 'Supplier'}</TableHead>
                <TableHead>{tText('Date', language)}</TableHead>
                <TableHead>{tText('Total', language)}</TableHead>
                <TableHead>{tText('Status', language)}</TableHead>
                <TableHead className="text-right">{language === 'ta' ? 'நடவடிக்கை' : 'Action'}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredPurchaseOrders.map(po => {
                const isComplete = po.status === 'received';
                const isPartial = po.status === 'partially_received';
                const isDraft = po.status === 'draft';
                const lateness = purchaseOrderLateness(po, effectiveNow);
                return (
                  <TableRow key={po.id}>
                    <TableCell className="font-bold">{po.id}</TableCell>
                    <TableCell>{suppliers.find(s => s.id === po.supplierId)?.name || 'Unknown'}</TableCell>
                    <TableCell>
                      <div>{po.date}</div>
                      {po.expectedDate && (
                        <div className="text-[10px] text-slate-400">Exp: {po.expectedDate}</div>
                      )}
                    </TableCell>
                    <TableCell>₹{po.totalAmount.toLocaleString()}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge className={
                          isComplete ? 'bg-emerald-100 text-emerald-800' :
                          isPartial ? 'bg-blue-100 text-blue-800' :
                          isDraft ? 'bg-slate-100 text-slate-700 capitalize' :
                          'bg-amber-100 text-amber-700 capitalize'
                        }>
                          {po.status === 'partially_received' ? 'Partially Received' : po.status}
                        </Badge>
                        {lateness.isLate && (
                          <Badge className="bg-rose-50 text-rose-700 border border-rose-200 text-[10px]">
                            Late by {lateness.daysLate}d
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      {isComplete ? (
                        <span className="text-xs font-semibold text-emerald-600 flex items-center justify-end gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> {language === 'ta' ? 'பெறப்பட்டது' : 'Fulfilled'}
                        </span>
                      ) : canReceive ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openReceiveModal(po)}
                          className="h-7 text-xs font-bold text-indigo-600 border-indigo-200 hover:bg-indigo-50"
                        >
                          <Truck className="w-3.5 h-3.5 mr-1" /> {language === 'ta' ? 'பொருட்களைப் பெறு' : 'Receive Goods'}
                        </Button>
                      ) : (
                        <div className="relative group inline-block" title={rcvTooltip}>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled
                            className="h-7 text-xs font-bold text-slate-400 border-slate-200 cursor-not-allowed opacity-60"
                          >
                            <Truck className="w-3.5 h-3.5 mr-1" /> {language === 'ta' ? 'பொருட்களைப் பெறு' : 'Receive Goods'}
                          </Button>
                          <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                            {rcvTooltip}
                          </div>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!receivingPO} onOpenChange={(open) => { if (!open) setReceivingPO(null); }}>
        <DialogContent>
          <form onSubmit={handleReceiveSubmit}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Truck className="text-indigo-600 w-5 h-5" /> Receive Goods - {receivingPO?.id}
              </DialogTitle>
              <DialogDescription>
                Record physical receipt of ordered stock, credit warehouse stock, and create an active batch.
              </DialogDescription>
            </DialogHeader>
            {receivingPO && (() => {
              const poItem = receivingPO.items[0];
              const itemObj = inventory.find(i => i.id === poItem?.itemId);
              const remaining = Math.max(0, (poItem?.quantity || 0) - (poItem?.receivedQuantity || 0));
              return (
                <div className="space-y-4 py-4">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 text-xs">
                    <div className="flex justify-between"><span className="text-slate-500">Item:</span><span className="font-bold">{itemObj?.name || 'Item'} ({itemObj?.sku})</span></div>
                    <div className="flex justify-between"><span className="text-slate-500">Total Ordered:</span><span className="font-bold">{poItem?.quantity} {itemObj?.unit}</span></div>
                    <div className="flex justify-between"><span className="text-slate-500">Already Received:</span><span className="font-bold">{poItem?.receivedQuantity || 0} {itemObj?.unit}</span></div>
                    <div className="flex justify-between border-t border-slate-200 pt-1 text-indigo-700"><span className="font-semibold">Remaining:</span><span className="font-black">{remaining} {itemObj?.unit}</span></div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Quantity to Receive</Label>
                      <Input
                        type="number"
                        min="1"
                        max={remaining}
                        value={receiveData.quantity}
                        onChange={e => setReceiveData({ ...receiveData, quantity: e.target.value })}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Destination Warehouse</Label>
                      <select
                        className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
                        value={receiveData.warehouseId}
                        onChange={e => setReceiveData({ ...receiveData, warehouseId: e.target.value })}
                        required
                      >
                        {warehouses.map(w => (
                          <option key={w.id} value={w.id}>{w.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Lot / Batch Number</Label>
                      <Input
                        value={receiveData.batchNumber}
                        onChange={e => setReceiveData({ ...receiveData, batchNumber: e.target.value })}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Expiry Date</Label>
                      <Input
                        type="date"
                        value={receiveData.expiryDate}
                        onChange={e => setReceiveData({ ...receiveData, expiryDate: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                </div>
              );
            })()}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setReceivingPO(null)}>Cancel</Button>
              <Button type="submit" className="bg-indigo-600 text-white font-bold">Confirm Receipt</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={openPO} onOpenChange={setOpenPO}>
        <DialogContent>
          <form onSubmit={handlePOSubmit}>
            <DialogHeader><DialogTitle>Create Purchase Order</DialogTitle></DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Supplier</Label>
                <select className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm" value={poData.supplierId} onChange={e => setPoData({ ...poData, supplierId: e.target.value })} required>
                  <option value="">-- Select Supplier --</option>
                  {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <Label>Item</Label>
                <select className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm" value={poData.itemId} onChange={e => setPoData({ ...poData, itemId: e.target.value })} required>
                  <option value="">-- Select Item --</option>
                  {inventory.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2"><Label>Quantity</Label><Input type="number" value={poData.quantity} onChange={e => setPoData({ ...poData, quantity: e.target.value })} required /></div>
                <div className="space-y-2"><Label>Rate (₹)</Label><Input type="number" value={poData.rate} onChange={e => setPoData({ ...poData, rate: e.target.value })} required /></div>
              </div>
              <div className="space-y-2">
                <Label>Expected Delivery Date (Optional)</Label>
                <Input type="date" value={poData.expectedDate} onChange={e => setPoData({ ...poData, expectedDate: e.target.value })} />
              </div>
            </div>
            <DialogFooter><Button type="submit" className="w-full bg-indigo-600 text-white">Generate PO</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={openSup} onOpenChange={setOpenSup}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader><DialogTitle>Supplier Management</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2"><Label>Name</Label><Input value={supData.name} onChange={e => setSupData({ ...supData, name: e.target.value })} /></div>
              <div className="space-y-2"><Label>Category</Label><Input value={supData.category} onChange={e => setSupData({ ...supData, category: e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2"><Label>Contact</Label><Input value={supData.contact} onChange={e => setSupData({ ...supData, contact: e.target.value })} /></div>
              <div className="space-y-2"><Label>Email</Label><Input value={supData.email} onChange={e => setSupData({ ...supData, email: e.target.value })} /></div>
            </div>
            <Button className="w-full bg-indigo-600 text-white" onClick={() => {
              onAddSupplier({ id: `SUP-${AppClock.getCurrentDate().getTime()}`, ...supData });
              setSupData({ name: '', contact: '', email: '', category: '' });
            }}>Add Supplier</Button>
            <Separator />
            <div className="max-h-[200px] overflow-y-auto space-y-2">
              {suppliers.map(s => (
                <div key={s.id} className={'p-2 border rounded-lg flex justify-between items-center' + (focusedSupplier === s.id ? ' border-indigo-500 bg-indigo-50' : '')}>
                  <div><p className="font-bold text-sm">{s.name}</p><p className="text-xs text-gray-500">{s.category}</p></div>
                  <Badge variant="outline">{s.contact}</Badge>
                </div>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
