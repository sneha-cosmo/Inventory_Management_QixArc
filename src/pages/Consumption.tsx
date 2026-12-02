import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ProductionOrder, Staff } from '../types';
import { Language, tText } from '../locales';
import { useActionGate } from '../hooks/useInventoryStore';

export default function ConsumptionPage({
  orders,
  onUpdateActuals,
  language = 'en',
  currentUser
}: {
  orders: ProductionOrder[];
  onUpdateActuals: (id: string, items: { itemId: string; actualQty: number; actualRate: number }[]) => void;
  language?: Language;
  currentUser?: Staff;
}) {
  const [orderId, setOrderId] = useState('');
  const [itemName, setItemName] = useState('');
  const [actualQty, setActualQty] = useState('');
  const [actualRate, setActualRate] = useState('');
  const consumptionGate = useActionGate(currentUser, 'recordConsumption', language);
  const canRecord = consumptionGate.allowed;
  const tooltip = consumptionGate.reason;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRecord) return;

    const order = orders.find(o => o.id === orderId);
    if (!order) {
      alert(language === 'ta' ? 'ஆணை ஐடி கிடைக்கவில்லை!' : 'Order ID not found. Please check and try again.');
      return;
    }

    if (order.status === 'completed') {
      alert(language === 'ta' ? 'இந்த ஆணை ஏற்கனவே முடிவடைந்தது!' : 'This order is already completed.');
      return;
    }

    const item = order.items.find(i => i.itemName.toLowerCase() === itemName.toLowerCase());
    if (!item) {
      alert(language === 'ta' ? `பொருள் "${itemName}" ஆணை ${orderId}-ல் இல்லை.` : `Item "${itemName}" not found in Order ${orderId}.`);
      return;
    }

    const actualItems = [
      {
        itemId: item.itemId,
        actualQty: Number(actualQty),
        actualRate: Number(actualRate)
      }
    ];

    onUpdateActuals(orderId, actualItems);
    setOrderId('');
    setItemName('');
    setActualQty('');
    setActualRate('');
    alert(language === 'ta' ? 'சரக்கு பயன்பாடு வெற்றிகரமாக பதிவுசெய்யப்பட்டது!' : 'Consumption recorded and order completed!');
  };

  return (
    <Card className="shadow-sm border-gray-200 max-w-2xl mx-auto">
      <CardHeader>
        <CardTitle>{tText('Record Actual Consumption', language)}</CardTitle>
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
              <Label htmlFor="actualQty">{tText('Actual Quantity Used', language)}</Label>
              <Input id="actualQty" type="number" placeholder="e.g. 110" value={actualQty} onChange={e => setActualQty(e.target.value)} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="actualRate">{tText('Actual Rate (₹)', language)}</Label>
              <Input id="actualRate" type="number" placeholder="e.g. 260" value={actualRate} onChange={e => setActualRate(e.target.value)} required />
            </div>
          </div>

          <Button
            type="submit"
            disabled={!canRecord}
            title={!canRecord ? tooltip : undefined}
            className="w-full bg-green-600 hover:bg-green-700 text-white h-12 text-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {tText('Record & Submit Consumption', language)}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
