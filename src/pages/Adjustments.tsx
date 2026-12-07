import React, { useState } from 'react';
import { Plus } from 'lucide-react';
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
import { InventoryAdjustment, InventoryItem, Staff, Warehouse } from '../types';
import { Language, tText } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { can, getPermissionDeniedTooltip } from '../rules/permissions';

export default function AdjustmentsPage({
  adjustments,
  inventory,
  warehouses,
  onAddAdjustment,
  language = 'en',
  currentUser
}: {
  adjustments: InventoryAdjustment[];
  inventory: InventoryItem[];
  warehouses: Warehouse[];
  onAddAdjustment: (a: InventoryAdjustment) => void;
  language?: Language;
  currentUser?: Staff;
}) {
  const [open, setOpen] = useState(false);
  const canAdjust = can(currentUser, 'makeAdjustments');
  const adjTooltip = getPermissionDeniedTooltip('makeAdjustments', language);
  const [formData, setFormData] = useState({
    itemId: '',
    warehouseId: warehouses[0]?.id || '',
    type: 'correction' as InventoryAdjustment['type'],
    quantity: '',
    reason: ''
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdjust) return;
    onAddAdjustment({
      id: `ADJ-${AppClock.getCurrentDate().getTime()}`,
      itemId: formData.itemId,
      warehouseId: formData.warehouseId,
      type: formData.type,
      quantity: Number(formData.quantity),
      date: AppClock.getCurrentDateString(),
      reason: formData.reason
    });
    setOpen(false);
    setFormData({ itemId: '', warehouseId: warehouses[0]?.id || '', type: 'correction', quantity: '', reason: '' });
  };

  return (
    <div className="space-y-6">
      <div className="inv-operation-bar justify-end">
        <Dialog open={open && canAdjust} onOpenChange={(val) => { if (canAdjust) setOpen(val); }}>
          {canAdjust ? (
            <DialogTrigger render={<Button className="bg-indigo-600 text-white rounded-xl font-bold" />}>
              <Plus className="mr-2 h-4 w-4" /> {language === 'ta' ? 'புதிய சரக்கு திருத்தம்' : 'New Adjustment'}
            </DialogTrigger>
          ) : (
            <div className="relative group inline-block" title={adjTooltip}>
              <Button
                disabled
                className="bg-indigo-600 opacity-60 cursor-not-allowed text-white rounded-xl font-bold"
              >
                <Plus className="mr-2 h-4 w-4" /> {language === 'ta' ? 'புதிய சரக்கு திருத்தம்' : 'New Adjustment'}
              </Button>
              <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                {adjTooltip}
              </div>
            </div>
          )}
          <DialogContent>
            <form onSubmit={handleSubmit}>
              <DialogHeader><DialogTitle>{language === 'ta' ? 'சரக்கு அளவு சரிசெய்தல்' : 'Inventory Adjustment'}</DialogTitle></DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label>{language === 'ta' ? 'உருப்படி / தயாரிப்பு' : 'Item'}</Label>
                  <select className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm" value={formData.itemId} onChange={e => setFormData({ ...formData, itemId: e.target.value })} required>
                    <option value="">{language === 'ta' ? '-- உருப்படியைத் தேர்ந்தெடுக்கவும் --' : '-- Select Item --'}</option>
                    {inventory.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>{language === 'ta' ? 'வகை' : 'Type'}</Label>
                    <select className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm" value={formData.type} onChange={e => setFormData({ ...formData, type: e.target.value as InventoryAdjustment['type'] })}>
                      <option value="correction">{language === 'ta' ? 'திருத்தம்' : 'Correction'}</option>
                      <option value="damage">{language === 'ta' ? 'சேதம்' : 'Damage'}</option>
                      <option value="theft">{language === 'ta' ? 'திருட்டு' : 'Theft'}</option>
                      <option value="return">{language === 'ta' ? 'திரும்பப் பெறுதல்' : 'Return'}</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <Label>{language === 'ta' ? 'அளவு (+/-)' : 'Quantity (+/-)'}</Label>
                    <Input type="number" value={formData.quantity} onChange={e => setFormData({ ...formData, quantity: e.target.value })} required />
                  </div>
                </div>
                <div className="space-y-2"><Label>{tText('Reason', language)}</Label><Input value={formData.reason} onChange={e => setFormData({ ...formData, reason: e.target.value })} required /></div>
              </div>
              <DialogFooter><Button type="submit" className="w-full bg-indigo-600 text-white font-bold">{language === 'ta' ? 'சரிசெய்தலைச் சேமி' : 'Record Adjustment'}</Button></DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <Card className="shadow-sm border-gray-200">
        <CardHeader><CardTitle>{tText('Adjustment History', language)}</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tText('Date', language)}</TableHead>
                <TableHead>{tText('Item', language)}</TableHead>
                <TableHead>{tText('Type', language)}</TableHead>
                <TableHead>{tText('Quantity', language)}</TableHead>
                <TableHead>{tText('Reason', language)}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {adjustments.map(adj => (
                <TableRow key={adj.id}>
                  <TableCell>{adj.date}</TableCell>
                  <TableCell className="font-medium">{inventory.find(i => i.id === adj.itemId)?.name}</TableCell>
                  <TableCell><Badge variant="outline" className="capitalize">{adj.type}</Badge></TableCell>
                  <TableCell className={adj.quantity > 0 ? 'text-green-600 font-bold' : 'text-red-600 font-bold'}>
                    {adj.quantity > 0 ? `+${adj.quantity}` : adj.quantity}
                  </TableCell>
                  <TableCell className="text-gray-500 text-sm">{adj.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
