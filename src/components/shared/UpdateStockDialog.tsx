import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import { InventoryItem } from '../../types';

export function UpdateStockDialog({
  item,
  onUpdate
}: {
  item: InventoryItem;
  onUpdate: (id: string, stock: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [stock, setStock] = useState(item.currentStock.toString());

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" className="text-indigo-600 border-indigo-200 hover:bg-indigo-50" />}>
        Adjust Stock
      </DialogTrigger>
      <DialogContent className="inv-stage-one-dialog sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle>Update Stock: {item.name}</DialogTitle>
          <DialogDescription>
            Manually adjust the current physical stock level.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="stock">Current Stock ({item.unit})</Label>
            <Input id="stock" type="number" value={stock} onChange={e => setStock(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => { onUpdate(item.id, Number(stock)); setOpen(false); }} className="w-full bg-indigo-600 hover:bg-indigo-700 text-white">
            Confirm Update
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
