import React, { useState, useMemo } from 'react';
import {
  ShieldAlert,
  Clock,
  CheckCircle2,
  Search,
  UploadCloud,
  Plus,
  QrCode,
  Layers
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import BatchImportModal from '../components/BatchImportModal';
import BatchTraceabilityPanel from '../components/BatchTraceabilityPanel';
import type { BackupSnapshot } from '../persistence/snapshot';
import { Batch, InventoryItem, Staff, Warehouse } from '../types';
import { Language } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { classifyExpiry } from '../rules/expiry';
import { can, getPermissionDeniedTooltip } from '../rules/permissions';
import { notify } from '../utils/toastBus';

export default function BatchesPage({
  batches,
  inventory,
  warehouses,
  currentUser,
  onAddBatch,
  onBulkImportBatches,
  onRecallBatch,
  checkPermission,
  language = 'en',
  now,
  getTraceSnapshot
}: {
  batches: Batch[];
  inventory: InventoryItem[];
  warehouses: Warehouse[];
  currentUser: Staff;
  onAddBatch: (b: Batch) => void;
  onBulkImportBatches: React.ComponentProps<typeof BatchImportModal>['onImportComplete'];
  onRecallBatch: (id: string) => void;
  checkPermission: (perm: keyof Staff['permissions']) => boolean;
  language?: Language;
  now?: Date;
  getTraceSnapshot?: () => BackupSnapshot;
}) {
  const effectiveNow = now ?? AppClock.getCurrentDate();
  const [open, setOpen] = useState(false);
  const [batchImportOpen, setBatchImportOpen] = useState(false);
  const canManageBatches = can(currentUser, 'manageBatches');
  const canImportBatches = canManageBatches;
  const batchTooltip = getPermissionDeniedTooltip('manageBatches', language);
  const canRecall = can(currentUser, 'executeRecall');
  const recallTooltip = getPermissionDeniedTooltip('executeRecall', language);

  const [formData, setFormData] = useState({
    itemId: inventory[0]?.id || '',
    batchNumber: '',
    manufactureDate: AppClock.getCurrentDateString(),
    expiryDate: '',
    quantity: '',
    warehouseId: warehouses[0]?.id || ''
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [itemFilter, setItemFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sandboxItemId, setSandboxItemId] = useState(inventory[0]?.id || '1');

  const handleAutoGenerateBatchNumber = () => {
    const selectedItem = inventory.find(i => i.id === formData.itemId);
    const prefix = selectedItem ? selectedItem.sku.split('-')[0].substring(0, 3).toUpperCase() : 'LOT';
    const cleanDate = AppClock.getCurrentDateString().replace(/-/g, '').substring(2, 8);
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    setFormData(prev => ({
      ...prev,
      batchNumber: `BAT-${prefix}-${cleanDate}-${randomSuffix}`
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkPermission('manageBatches')) {
      notify({ variant: 'error', messageKey: 'toast.batches.permissionDenied' });
      return;
    }
    if (!formData.itemId) return;

    const mDate = formData.manufactureDate || AppClock.getCurrentDateString();
    onAddBatch({
      id: `BAT-${AppClock.getCurrentDate().getTime()}`,
      itemId: formData.itemId,
      batchNumber: formData.batchNumber || `BAT-LOT-${Math.floor(Math.random() * 10000)}`,
      manufactureDate: mDate,
      expiryDate: formData.expiryDate || AppClock.offsetDaysString(365),
      quantity: Number(formData.quantity) || 0,
      warehouseId: formData.warehouseId
    });

    setOpen(false);
    setFormData({
      itemId: inventory[0]?.id || '',
      batchNumber: '',
      manufactureDate: AppClock.getCurrentDateString(),
      expiryDate: '',
      quantity: '',
      warehouseId: warehouses[0]?.id || ''
    });
  };

  const enrichedBatches = useMemo(() => {
    return batches.map(batch => {
      const classification = classifyExpiry(batch.expiryDate, effectiveNow);
      return {
        ...batch,
        diffDays: classification.diffDays,
        statusLabel: classification.status,
        badgeClass: classification.badgeClass,
        label: classification.label
      };
    });
  }, [batches, effectiveNow]);

  const stats = useMemo(() => {
    const totalLots = enrichedBatches.length;
    let expiredUrgentCount = 0;
    let cautionCount = 0;
    let healthyCount = 0;
    let recalledCount = 0;

    enrichedBatches.forEach(b => {
      if (b.recalled) {
        recalledCount++;
      } else {
        if (b.diffDays <= 7) {
          expiredUrgentCount++;
        } else if (b.diffDays <= 30) {
          cautionCount++;
        } else {
          healthyCount++;
        }
      }
    });

    return { totalLots, expiredUrgentCount, cautionCount, healthyCount, recalledCount };
  }, [enrichedBatches]);

  const filteredBatches = useMemo(() => {
    return enrichedBatches.filter(b => {
      const item = inventory.find(i => i.id === b.itemId);
      const itemName = item?.name || '';

      const matchesSearch =
        b.batchNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
        itemName.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesItem = itemFilter === 'all' || b.itemId === itemFilter;

      let matchesStatus = true;
      if (statusFilter === 'expired') matchesStatus = b.diffDays <= 0 && !b.recalled;
      else if (statusFilter === 'critical' || statusFilter === 'urgent') matchesStatus = b.diffDays > 0 && b.diffDays <= 7 && !b.recalled;
      else if (statusFilter === 'near_expiry' || statusFilter === 'low' || statusFilter === 'attention') matchesStatus = b.diffDays > 7 && b.diffDays <= 30 && !b.recalled;
      else if (statusFilter === 'healthy' || statusFilter === 'optimal') matchesStatus = b.diffDays > 30 && !b.recalled;
      else if (statusFilter === 'recalled') matchesStatus = !!b.recalled;

      return matchesSearch && matchesItem && matchesStatus;
    });
  }, [enrichedBatches, searchQuery, itemFilter, statusFilter, inventory]);

  const fifoItemBatches = useMemo(() => {
    return enrichedBatches
      .filter(b => b.itemId === sandboxItemId)
      .sort((a, b) => AppClock.parse(a.manufactureDate) - AppClock.parse(b.manufactureDate));
  }, [enrichedBatches, sandboxItemId]);

  return (
    <div className="space-y-6">
      {getTraceSnapshot && <BatchTraceabilityPanel getSnapshot={getTraceSnapshot} user={currentUser} />}
      {stats.expiredUrgentCount > 0 && (
        <div className="flex items-center gap-3 bg-red-50 border border-red-200 text-red-900 p-4 rounded-2xl shadow-sm">
          <ShieldAlert className="w-5 h-5 text-red-600 flex-shrink-0 animate-bounce" />
          <div className="flex-1 text-xs">
            <span className="font-bold">CRITICAL EXPIRY ALERT:</span> There are <span className="font-extrabold">{stats.expiredUrgentCount} batch(es)</span> that are currently expired or expiring within 7 days. Review and recall or prioritize immediate dispatch!
          </div>
        </div>
      )}

      <div className="inv-metric-band inv-batch-kpis grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        <Card className="shadow-sm border-gray-200 bg-white">
          <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold text-gray-500 uppercase">{language === 'ta' ? 'மொத்த தொகுதிகள்' : 'Total Lot Registers'}</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-gray-900">{stats.totalLots}</div>
            <p className="text-[10px] text-gray-400 mt-0.5">{language === 'ta' ? 'அனைத்து கிடங்குகளிலும்' : 'Across all warehouses'}</p>
          </CardContent>
        </Card>

        <Card className="shadow-sm border-gray-200 bg-white">
          <CardHeader className="pb-2">
            <div className="flex justify-between items-center">
              <CardTitle className="text-xs font-semibold text-gray-500 uppercase">{language === 'ta' ? 'காலாவதியானவை & அவசரமானவை' : 'Expired & Urgent'}</CardTitle>
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-red-600">{stats.expiredUrgentCount}</div>
            <p className="text-[10px] text-red-500 font-medium mt-0.5">{language === 'ta' ? 'காலாவதி தூரம் ≤ 7 நாட்கள்' : 'Expires in ≤ 7 days'}</p>
          </CardContent>
        </Card>

        <Card className="shadow-sm border-gray-200 bg-white">
          <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold text-gray-500 uppercase">{language === 'ta' ? 'வரவிருக்கும் எச்சரிக்கைகள்' : 'Upcoming Alerts'}</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-orange-500">{stats.cautionCount}</div>
            <p className="text-[10px] text-orange-500 font-medium mt-0.5">{language === 'ta' ? 'எச்சரிக்கை வரம்பு (8 - 30 நாட்கள்)' : 'Expiry warning (8 - 30 days)'}</p>
          </CardContent>
        </Card>

        <Card className="shadow-sm border-gray-200 bg-white">
          <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold text-gray-500 uppercase">{language === 'ta' ? 'உகந்த தொகுதிகள்' : 'Optimal Batches'}</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-emerald-600">{stats.healthyCount}</div>
            <p className="text-[10px] text-emerald-500 font-medium mt-0.5">{language === 'ta' ? 'பாதுகாப்பான நிலை (> 30 நாட்கள்)' : 'Safe status (> 30 days)'}</p>
          </CardContent>
        </Card>

        <Card className="shadow-sm border-gray-200 bg-white border-l-4 border-l-rose-500 bg-rose-50/20">
          <CardHeader className="pb-2"><CardTitle className="text-xs font-semibold text-gray-500 uppercase">{language === 'ta' ? 'திரும்பப் பெறப்பட்டவை' : 'Quarantined / Recalled'}</CardTitle></CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-rose-800">{stats.recalledCount}</div>
            <p className="text-[10px] text-rose-600 font-medium mt-0.5">{language === 'ta' ? 'விற்பனை தற்காலிக நிறுத்தம்' : 'Withdrawn from sales pipelines'}</p>
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-sm border-gray-200 bg-gradient-to-tr from-slate-50 to-indigo-50/30">
        <CardHeader className="pb-3">
          <div className="lg:flex justify-between items-center">
            <div>
              <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-indigo-600" />
                FIFO Interactive Auto-Sell Simulator
              </CardTitle>
              <CardDescription className="text-xs mt-0.5">
                Indian standard supply chain auto-deduct scheduler. Highlight oldest batch to be sold first chronologically.
              </CardDescription>
            </div>
            <div className="mt-2 lg:mt-0 flex gap-2">
              <label className="text-xs text-slate-500 self-center font-semibold">Select Item:</label>
              <select
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                value={sandboxItemId}
                onChange={e => setSandboxItemId(e.target.value)}
              >
                {inventory.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="bg-white rounded-xl border border-slate-100 p-4">
            {fifoItemBatches.length === 0 ? (
              <p className="text-xs text-center text-slate-400 py-3 italic">No active batches recorded for this item. Add some batches above to simulate FIFO rules.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">Chronological FIFO Dispatch Schedule:</span>
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 bg-indigo-100 text-indigo-700 rounded-lg">
                    Sorted by oldest manufacture date
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-4 pt-1">
                  {fifoItemBatches.map((batch, index) => {
                    const isNextToSell =
                      !batch.recalled &&
                      batch.quantity > 0 &&
                      fifoItemBatches.findIndex(b => !b.recalled && b.quantity > 0) === index;

                    return (
                      <div
                        key={batch.id}
                        className={`relative p-3 rounded-xl border p-3 flex flex-col justify-between transition-all ${
                          batch.recalled
                            ? 'bg-rose-50/50 border-rose-200 opacity-60'
                            : batch.quantity === 0
                              ? 'bg-slate-50 border-slate-200 opacity-50'
                              : isNextToSell
                                ? 'bg-indigo-50/70 border-indigo-300 ring-2 ring-indigo-600 ring-offset-1'
                                : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {isNextToSell && (
                          <span className="absolute -top-2.5 left-3 px-2 py-0.5 text-[9px] font-black tracking-wider uppercase rounded-full bg-indigo-600 text-white shadow-sm flex items-center gap-1 animate-pulse">
                            <CheckCircle2 className="w-2.5 h-2.5" /> Next to Sell
                          </span>
                        )}
                        <div>
                          <div className="flex justify-between items-start">
                            <span className="font-mono text-xs font-bold text-slate-900">{batch.batchNumber}</span>
                            {batch.recalled ? (
                              <span className="text-[8px] font-extrabold uppercase bg-rose-200 text-rose-800 px-1 rounded-md">Recalled</span>
                            ) : batch.quantity === 0 ? (
                              <span className="text-[8px] font-bold uppercase bg-slate-200 text-slate-500 px-1 rounded-md">Depleted</span>
                            ) : (
                              <span className="text-[9px] font-extrabold text-slate-400 font-mono">Pos #{index + 1}</span>
                            )}
                          </div>

                          <div className="mt-2 space-y-1 text-[10px]">
                            <div className="flex justify-between text-slate-500">
                              <span>Lot Stock:</span>
                              <span className="font-bold text-slate-800">{batch.quantity} {inventory.find(i => i.id === batch.itemId)?.unit}</span>
                            </div>
                            <div className="flex justify-between text-slate-500">
                              <span>Mfg Date:</span>
                              <span className="font-medium text-slate-800">{batch.manufactureDate}</span>
                            </div>
                            <div className="flex justify-between text-slate-500">
                              <span>Expiry:</span>
                              <span className="font-medium text-slate-800">{batch.expiryDate}</span>
                            </div>
                          </div>
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-slate-100 flex justify-between items-center">
                          <span className={`text-[9px] font-bold uppercase ${
                            batch.diffDays <= 0 ? 'text-red-600' : batch.diffDays <= 7 ? 'text-red-500' : 'text-slate-500'
                          }`}>
                            {batch.diffDays <= 0 ? 'Expired' : `Exp in ${batch.diffDays}D`}
                          </span>
                          <span className="text-[8px] text-slate-400">
                            {warehouses.find(w => w.id === batch.warehouseId)?.name.split(' ')[0]}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3">
          <div className="flex-1 flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                placeholder="Search Lot Number or Item Name..."
                className="pl-9 h-10 w-full rounded-xl"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
            </div>

            <select
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
              value={itemFilter}
              onChange={e => setItemFilter(e.target.value)}
            >
              <option value="all">-- All Products (Stock View) --</option>
              {inventory.map(i => (
                <option key={i.id} value={i.id}>{i.name} (Active: {i.currentStock} {i.unit})</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            {canImportBatches ? (
              <Button
                onClick={() => setBatchImportOpen(true)}
                variant="outline"
                className="border-indigo-200 text-indigo-700 hover:bg-indigo-50 hover:text-indigo-800 rounded-xl font-bold shadow-2xs h-10 px-4"
              >
                <UploadCloud className="mr-2 h-4 w-4 text-indigo-600" /> {language === 'ta' ? 'தொகுதிகள் இறக்குமதி' : 'Import Batches'}
              </Button>
            ) : (
              <div title={language === 'ta' ? 'நிர்வாகி மற்றும் சரக்கு மேலாளர் மட்டுமே தொகுதிகளை இறக்குமதி செய்ய முடியும்.' : 'Only Admin and Inventory Manager can import batches.'}>
                <Button
                  variant="outline"
                  disabled
                  className="rounded-xl border-dashed border-slate-300 text-slate-400 cursor-not-allowed opacity-60 h-10 px-4"
                >
                  <UploadCloud className="mr-2 h-4 w-4" /> {language === 'ta' ? 'தொகுதிகள் இறக்குமதி' : 'Import Batches'}
                </Button>
              </div>
            )}

            <BatchImportModal
              open={batchImportOpen}
              onOpenChange={setBatchImportOpen}
              inventory={inventory}
              batches={batches}
              warehouses={warehouses}
              currentUser={currentUser}
              language={language}
              onImportComplete={onBulkImportBatches}
            />

            <Dialog open={open && canManageBatches} onOpenChange={(val) => { if (canManageBatches) setOpen(val); }}>
              {canManageBatches ? (
                <DialogTrigger render={<Button className="bg-indigo-600 text-white rounded-xl h-10 px-4" />}>
                  <Plus className="mr-2 h-4 w-4" /> Assign Batch Lot
                </DialogTrigger>
              ) : (
                <div className="relative group inline-block" title={batchTooltip}>
                  <Button disabled className="bg-indigo-600 opacity-60 cursor-not-allowed text-white rounded-xl h-10 px-4">
                    <Plus className="mr-2 h-4 w-4" /> Assign Batch Lot
                  </Button>
                  <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                    {batchTooltip}
                  </div>
                </div>
              )}
              <DialogContent className="max-w-md">
                <form onSubmit={handleSubmit}>
                  <DialogHeader>
                    <DialogTitle>Assign Batch / Lot Number</DialogTitle>
                    <CardDescription>Assign new manufacturing and expiration records to track inventories chronologically.</CardDescription>
                  </DialogHeader>
                  <div className="space-y-4 py-4 text-slate-800">
                    <div className="space-y-1.5">
                      <Label>Target Inventory Item</Label>
                      <select
                        className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm text-[#1A1A1A]"
                        value={formData.itemId}
                        onChange={e => setFormData({ ...formData, itemId: e.target.value })}
                        required
                      >
                        <option value="">-- Select Item --</option>
                        {inventory.map(i => <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>)}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between items-center">
                        <Label>Batch / Lot Number</Label>
                        <button
                          type="button"
                          onClick={handleAutoGenerateBatchNumber}
                          className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                        >
                          <QrCode className="w-3.5 h-3.5" /> Auto-Generate
                        </button>
                      </div>
                      <Input
                        placeholder="e.g. BAT-COT-26A"
                        value={formData.batchNumber}
                        onChange={e => setFormData({ ...formData, batchNumber: e.target.value })}
                        required
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label>Manufacture Date</Label>
                        <Input
                          type="date"
                          value={formData.manufactureDate}
                          onChange={e => setFormData({ ...formData, manufactureDate: e.target.value })}
                          required
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Expiry Date</Label>
                        <Input
                          type="date"
                          value={formData.expiryDate}
                          onChange={e => setFormData({ ...formData, expiryDate: e.target.value })}
                          required
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label>Receivable Quantity</Label>
                        <Input
                          type="number"
                          placeholder="e.g. 150"
                          value={formData.quantity}
                          onChange={e => setFormData({ ...formData, quantity: e.target.value })}
                          required
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Destination Warehouse</Label>
                        <select
                          className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm text-[#1A1A1A]"
                          value={formData.warehouseId}
                          onChange={e => setFormData({ ...formData, warehouseId: e.target.value })}
                          required
                        >
                          {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                        </select>
                      </div>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button type="submit" className="w-full bg-indigo-600 text-white rounded-xl">Assign & Add to Stock</Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1.5 border-b border-gray-100">
          {[
            { id: 'all', label: 'All Lots', count: enrichedBatches.length },
            { id: 'expired', label: 'Expired (≤0d)', count: enrichedBatches.filter(b => b.diffDays <= 0 && !b.recalled).length, color: 'text-red-700 bg-red-50' },
            { id: 'critical', label: 'Critical (1-7d)', count: enrichedBatches.filter(b => b.diffDays > 0 && b.diffDays <= 7 && !b.recalled).length, color: 'text-rose-600 bg-rose-50' },
            { id: 'near_expiry', label: 'Near Expiry (8-30d)', count: enrichedBatches.filter(b => b.diffDays > 7 && b.diffDays <= 30 && !b.recalled).length, color: 'text-amber-600 bg-amber-50' },
            { id: 'healthy', label: 'Healthy (>30d)', count: enrichedBatches.filter(b => b.diffDays > 30 && !b.recalled).length, color: 'text-emerald-600 bg-emerald-50' },
            { id: 'recalled', label: 'Quarantined', count: enrichedBatches.filter(b => b.recalled).length, color: 'text-slate-700 bg-slate-100' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-bold rounded-xl whitespace-nowrap transition-all border flex items-center gap-1.5 ${
                statusFilter === tab.id
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-white text-slate-600 hover:bg-slate-50 border-slate-200'
              }`}
            >
              <span className={statusFilter === tab.id ? 'text-white' : tab.color || 'text-indigo-600 font-bold'}>{tab.label}</span>
              <span className={`text-[10px] px-1.5 py-0.25 rounded-md ${
                statusFilter === tab.id ? 'bg-indigo-700 text-indigo-100' : 'bg-slate-100 text-slate-500'
              }`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        <Card className="shadow-sm border-gray-200 bg-white">
          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-slate-50">
                <TableRow>
                  <TableHead className="font-bold text-xs text-slate-600">Lot/Batch Number</TableHead>
                  <TableHead className="font-bold text-xs text-slate-600">Product Item</TableHead>
                  <TableHead className="font-bold text-xs text-slate-600">Warehouse</TableHead>
                  <TableHead className="font-bold text-xs text-slate-600 text-right">Available Stock</TableHead>
                  <TableHead className="font-bold text-xs text-slate-600">Mfg Date</TableHead>
                  <TableHead className="font-bold text-xs text-slate-600">Expiry Date</TableHead>
                  <TableHead className="font-bold text-xs text-slate-600">Health Warning Status</TableHead>
                  <TableHead className="font-bold text-xs text-slate-600 text-center">Safety Action Action-Line</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredBatches.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-slate-400 py-8 italic text-xs">
                      No matching batch or lot records found matching active filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredBatches.map(batch => {
                    const item = inventory.find(i => i.id === batch.itemId);
                    const unitLabel = item?.unit || 'units';

                    return (
                      <TableRow key={batch.id} className={batch.recalled ? 'bg-rose-50/20' : ''}>
                        <TableCell className="font-mono font-bold text-slate-900 text-xs flex items-center gap-2">
                          <Layers className="w-3.5 h-3.5 text-indigo-500" />
                          {batch.batchNumber}
                        </TableCell>

                        <TableCell className="font-medium text-xs text-slate-800">
                          {item?.name}
                          <p className="text-[10px] text-slate-400 font-mono mt-0.5">{item?.sku}</p>
                        </TableCell>

                        <TableCell className="text-xs text-slate-600">
                          {warehouses.find(w => w.id === batch.warehouseId)?.name || 'Central Unit'}
                        </TableCell>

                        <TableCell className="text-right text-xs font-bold font-mono">
                          {batch.recalled ? (
                            <span className="text-rose-700 line-through">₹{batch.quantity.toLocaleString()}</span>
                          ) : (
                            <span className={
                              batch.quantity === 0 ? 'text-gray-400' :
                              batch.quantity <= 50 ? 'text-orange-600' : 'text-slate-800'
                            }>
                              {batch.quantity.toLocaleString()} {unitLabel}
                            </span>
                          )}
                        </TableCell>

                        <TableCell className="text-xs text-slate-600 font-mono">
                          {batch.manufactureDate}
                        </TableCell>

                        <TableCell className="text-xs text-slate-600 font-mono">
                          {batch.expiryDate}
                        </TableCell>

                        <TableCell>
                          {batch.recalled ? (
                            <span className="inline-flex px-2 py-0.5 text-[10px] font-black rounded-lg border bg-rose-200 text-rose-950 border-rose-400 uppercase">
                              RECALLED
                            </span>
                          ) : (
                            <Badge className={`capitalize py-0.5 ${batch.badgeClass}`}>
                              {batch.label || batch.statusLabel}
                            </Badge>
                          )}
                        </TableCell>

                        <TableCell className="text-center">
                          {batch.recalled ? (
                            <div className="text-[11px] font-black text-rose-800 bg-rose-100/50 border border-rose-200 px-3 py-1 rounded-xl flex items-center justify-center gap-1">
                              <ShieldAlert className="w-3 h-3 text-rose-700 flex-shrink-0 animate-pulse" />
                              Quarantined & Pulled
                            </div>
                          ) : canRecall ? (
                            <Button
                              onClick={() => {
                                if (!checkPermission('executeRecall')) return;
                                if (window.confirm(`[Simulation Mode] Are you sure you want to trigger emergency recall workflow for Lot #${batch.batchNumber}? ${batch.quantity} ${unitLabel} will be placed on a recall hold. Verify physical quarantine separately.`)) {
                                  onRecallBatch(batch.id);
                                }
                              }}
                              className="bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white rounded-xl text-xs h-8 px-3 border border-rose-200 select-none shadow-none cursor-pointer"
                            >
                              <ShieldAlert className="w-3.5 h-3.5 mr-1" /> Recall Lot
                            </Button>
                          ) : (
                            <div className="relative group inline-block" title={recallTooltip}>
                              <Button
                                disabled
                                className="bg-rose-50 text-rose-300 border border-rose-100 rounded-xl text-xs h-8 px-3 opacity-60 cursor-not-allowed select-none shadow-none"
                              >
                                <ShieldAlert className="w-3.5 h-3.5 mr-1" /> Recall Lot
                              </Button>
                              <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                                {recallTooltip}
                              </div>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
