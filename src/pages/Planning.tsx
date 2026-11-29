import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InventoryItem, ProductionOrder, Staff } from '../types';
import { Language, tText } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { can, getPermissionDeniedTooltip } from '../rules/permissions';

export default function PlanningPage({
  inventory,
  onAddOrder,
  language = 'en',
  currentUser
}: {
  inventory: InventoryItem[];
  onAddOrder: (order: ProductionOrder) => void;
  language?: Language;
  currentUser?: Staff;
}) {
  const [orderId, setOrderId] = useState('');
  const [itemName, setItemName] = useState('');
  const [plannedQty, setPlannedQty] = useState('');
  const [plannedRate, setPlannedRate] = useState('');
  const canManage = can(currentUser, 'manageProduction');
  const tooltip = getPermissionDeniedTooltip('manageProduction', currentUser?.role);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (!itemName) {
      alert(language === 'ta' ? 'தயாரிப்பு பெயர் உள்ளிடவும்' : 'Please enter an item name.');
      return;
    }

    const item = inventory.find(i => i.name.toLowerCase() === itemName.toLowerCase());

    const newOrder: ProductionOrder = {
      id: orderId || `ORD-${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`,
      date: AppClock.getCurrentDateString(),
      status: 'planned',
      items: [
        {
          id: Math.random().toString(36).substr(2, 9),
          itemId: item?.id || itemName.toLowerCase().replace(/\s+/g, '-'),
          itemName,
          plannedQty: Number(plannedQty),
          plannedRate: Number(plannedRate)
        }
      ]
    };

    onAddOrder(newOrder);
    setOrderId('');
    setItemName('');
    setPlannedQty('');
    setPlannedRate('');
    alert(language === 'ta' ? 'தயாரிப்பு திட்டம் வெற்றிகரமாக உருவாக்கப்பட்டது!' : 'Production plan created successfully!');
  };

  return (
    <Card className="shadow-sm border-gray-200 max-w-2xl mx-auto">
      <CardHeader>
        <CardTitle>{tText('Create Production Plan', language)}</CardTitle>
        <CardDescription>{tText('Define the expected quantities and costs for a new production run.', language)}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label htmlFor="orderId">{tText('Order ID', language)}</Label>
              <Input id="orderId" placeholder="e.g. ORD-001" value={orderId} onChange={e => setOrderId(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="itemName">{tText('Item Name', language)}</Label>
              <Input id="itemName" placeholder="e.g. Fabric (Cotton)" value={itemName} onChange={e => setItemName(e.target.value)} required />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label htmlFor="plannedQty">{tText('Planned Quantity', language)}</Label>
              <Input id="plannedQty" type="number" placeholder="e.g. 100" value={plannedQty} onChange={e => setPlannedQty(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="plannedRate">{tText('Planned Rate', language)} (₹)</Label>
              <Input id="plannedRate" type="number" placeholder="e.g. 250" value={plannedRate} onChange={e => setPlannedRate(e.target.value)} required />
            </div>
          </div>

          <Button
            type="submit"
            disabled={!canManage}
            title={!canManage ? tooltip : undefined}
            className="w-full bg-indigo-600 hover:bg-indigo-700 text-white h-12 text-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {tText('Add Planned Item', language)}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
