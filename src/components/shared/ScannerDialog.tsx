import React, { useState } from 'react';
import { Scan, Maximize, Barcode } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import { InventoryItem } from '../../types';

export function ScannerDialog({
  inventory,
  onScan,
  trigger
}: {
  inventory: InventoryItem[];
  onScan: (item: InventoryItem) => void;
  trigger?: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [error, setError] = useState('');

  const handleScan = (code: string) => {
    const item = inventory.find(i => i.barcode === code || i.id === code || i.sku === code);
    if (item) {
      onScan(item);
      setOpen(false);
      setManualCode('');
      setError('');
    } else {
      setError('Item not found for code: ' + code);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          trigger || (
            <button className="flex items-center gap-2 p-3 bg-white border border-gray-200 rounded-2xl shadow-sm text-gray-500 hover:text-indigo-600 hover:border-indigo-200 transition-all active:scale-95 cursor-pointer">
              <Scan size={20} />
              <span className="text-sm font-semibold pr-1">Finder</span>
            </button>
          )
        }
      />
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <DialogTitle className="flex items-center gap-2">
              <Scan className="text-indigo-600" /> Smart Barcode Scanner
            </DialogTitle>
            <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 text-[10px]">
              Simulation Mode
            </Badge>
          </div>
          <DialogDescription>
            Scan a barcode or enter the code manually to quickly find an item in your inventory. Camera feed is simulated in-browser.
          </DialogDescription>
        </DialogHeader>

        <div className="py-8 space-y-6">
          <div className="relative aspect-video bg-gray-50 rounded-2xl border-2 border-dashed border-gray-200 flex flex-col items-center justify-center overflow-hidden">
            <div className="absolute inset-0 bg-indigo-500/5 backdrop-blur-[1px]" />
            <div className="relative z-10 w-48 h-0.5 bg-red-500 animate-bounce shadow-[0_0_15px_rgba(239,68,68,0.5)]" />
            <div className="relative z-10 p-6 bg-white shadow-xl rounded-full mb-4">
              <Maximize className="w-8 h-8 text-indigo-400 animate-pulse" />
            </div>
            <p className="relative z-10 text-xs font-bold text-gray-400 uppercase tracking-widest">Awaiting Video Link...</p>

            <div className="absolute bottom-4 flex gap-2 z-20">
              <Button size="sm" variant="secondary" className="text-[10px] h-7 rounded-full bg-white/80" onClick={() => handleScan('5012345678901')}>Simulate FAB-001</Button>
              <Button size="sm" variant="secondary" className="text-[10px] h-7 rounded-full bg-white/80" onClick={() => handleScan('5012345678902')}>Simulate THR-001</Button>
            </div>
          </div>

          <div className="space-y-4">
            <div className="relative">
              <Input
                placeholder="Type Barcode / SKU manually..."
                value={manualCode}
                onChange={e => setManualCode(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleScan(manualCode)}
                className="rounded-xl h-12 pl-12 focus:ring-indigo-500"
              />
              <Barcode className="absolute left-4 top-3.5 text-gray-300 w-5 h-5" />
              <Button
                onClick={() => handleScan(manualCode)}
                className="absolute right-1 top-1 h-10 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs px-4"
              >
                Find Item
              </Button>
            </div>
            {error && <p className="text-xs text-red-500 font-medium px-2">{error}</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
