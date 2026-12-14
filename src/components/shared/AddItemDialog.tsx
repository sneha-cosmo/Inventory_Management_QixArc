import React, { useEffect, useState } from 'react';
import { Plus, Barcode } from 'lucide-react';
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
import { Category, InventoryItem, Staff } from '../../types';
import { Language, LOCALES, type LocaleKey } from '../../locales';
import { validateItemClassification, type ItemClassification } from '../../rules/itemCategories';
import { ItemClassificationFields } from './ItemClassificationFields';
import { can, getPermissionDeniedTooltip } from '../../rules/permissions';
import {
  getGstRateDropdownOptions,
  GST_ACCOUNTANT_CONFIRMATION_NOTE
} from '../../rules/gstRates';
import { generateEan13Barcode } from '../../utils/bulkImport';

export function AddItemDialog({
  onAdd,
  categories,
  currentUser,
  language = 'en',
  externalOpen,
  onExternalOpenChange,
  initialBarcode,
  hideTrigger = false
}: {
  onAdd: (item: InventoryItem) => boolean | void;
  categories: Category[];
  currentUser?: Staff;
  language?: Language;
  externalOpen?: boolean;
  onExternalOpenChange?: (open: boolean) => void;
  initialBarcode?: string;
  hideTrigger?: boolean;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = typeof externalOpen === 'boolean';
  const open = isControlled ? externalOpen : internalOpen;
  const setOpen = (val: boolean) => {
    if (isControlled) {
      onExternalOpenChange?.(val);
    } else {
      setInternalOpen(val);
    }
  };
  const canAdd = can(currentUser, 'editInventory');
  const tooltipText = getPermissionDeniedTooltip('editInventory', language);
  const [classification, setClassification] = useState<ItemClassification>(() => ({
    categoryId: categories.find(category => !category.parentId && category.active !== false)?.id ?? ''
  }));
  const [classificationError, setClassificationError] = useState<LocaleKey>();
  const [formData, setFormData] = useState({
    name: '',
    sku: '',
    barcode: initialBarcode || '',
    currentStock: '',
    minStock: '',
    dailyConsumption: '',
    leadTime: '',
    safetyStock: '',
    unit: 'kg',
    description: '',
    hsnCode: '',
    gstRate: '18'
  });

  useEffect(() => {
    if (open && initialBarcode) {
      setFormData(prev => ({ ...prev, barcode: initialBarcode }));
    }
  }, [open, initialBarcode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!can(currentUser, 'editInventory')) return;
    const problem = validateItemClassification(classification, categories);
    if (problem) {
      setClassificationError(problem);
      return;
    }
    const newItem: InventoryItem = {
      id: Math.random().toString(36).substr(2, 9),
      name: formData.name,
      sku: formData.sku || `SKU-${Math.random().toString(36).substr(2, 6).toUpperCase()}`,
      barcode: formData.barcode,
      ...classification,
      currentStock: Number(formData.currentStock),
      minStock: Number(formData.minStock),
      dailyConsumption: Number(formData.dailyConsumption),
      leadTime: Number(formData.leadTime),
      safetyStock: Number(formData.safetyStock),
      unit: formData.unit,
      description: formData.description,
      hsnCode: formData.hsnCode || '9987',
      gstRate: Number(formData.gstRate)
    };
    if (onAdd(newItem) === false) return;
    setOpen(false);
    setClassification({ categoryId: categories.find(category => !category.parentId && category.active !== false)?.id ?? '' });
    setClassificationError(undefined);
    setFormData({
      name: '',
      sku: '',
      barcode: '',
      currentStock: '',
      minStock: '',
      dailyConsumption: '',
      leadTime: '',
      safetyStock: '',
      unit: 'kg',
      description: '',
      hsnCode: '',
      gstRate: '18'
    });
  };

  return (
    <Dialog open={open && canAdd} onOpenChange={(val) => { if (canAdd) setOpen(val); }}>
      {!hideTrigger && (canAdd ? (
        <DialogTrigger render={<Button className="bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl" />}>
          <>
            <Plus className="mr-2 h-4 w-4" /> Add New Item
          </>
        </DialogTrigger>
      ) : (
        <div className="relative group inline-block" title={tooltipText}>
          <Button
            disabled
            className="bg-indigo-600 opacity-60 cursor-not-allowed text-white rounded-xl"
          >
            <Plus className="mr-2 h-4 w-4" /> Add New Item
          </Button>
          <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
            {tooltipText}
          </div>
        </div>
      ))}
      <DialogContent className="inv-stage-one-dialog sm:max-w-[600px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Add New Inventory Item</DialogTitle>
            <DialogDescription>Enter the parameters for a new item in your master list.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Item Name</Label>
                <Input placeholder="e.g. Fabric (Cotton)" value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} required />
              </div>
              <div className="space-y-2">
                <Label>Internal SKU</Label>
                <Input placeholder="e.g. SKU-123" value={formData.sku} onChange={e => setFormData({ ...formData, sku: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Barcode (EAN/UPC)</Label>
                <div className="flex gap-2">
                  <Input placeholder="Barcode" value={formData.barcode} onChange={e => setFormData({ ...formData, barcode: e.target.value })} />
                  <Button type="button" variant="outline" size="icon" title="Generate Barcode" onClick={() => setFormData({ ...formData, barcode: generateEan13Barcode() })}>
                    <Barcode size={16} />
                  </Button>
                </div>
              </div>
            </div>
            <ItemClassificationFields categories={categories} value={classification} language={language}
              onChange={value => { setClassification(value); setClassificationError(undefined); }} />
            {classificationError && <p role="alert" className="text-sm text-red-700">{LOCALES[language][classificationError]}</p>}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Unit</Label>
                <Input value={formData.unit} onChange={e => setFormData({ ...formData, unit: e.target.value })} placeholder="kg, pcs, etc." required />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>HSN / SAC Code</Label>
                <Input placeholder="e.g. 5208" value={formData.hsnCode} onChange={e => setFormData({ ...formData, hsnCode: e.target.value })} maxLength={8} />
              </div>
              <div className="space-y-2">
                <Label>GST Tax Slab</Label>
                <select
                  className="w-full flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm text-[#1A1A1A]"
                  value={formData.gstRate}
                  onChange={e => setFormData({ ...formData, gstRate: e.target.value })}
                  required
                >
                  {getGstRateDropdownOptions().map(opt => (
                    <option key={opt.value} value={opt.value.toString()}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-500">{GST_ACCOUNTANT_CONFIRMATION_NOTE}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Current Stock</Label>
                <Input type="number" placeholder="0" value={formData.currentStock} onChange={e => setFormData({ ...formData, currentStock: e.target.value })} required />
              </div>
              <div className="space-y-2">
                <Label>Minimum Stock</Label>
                <Input type="number" placeholder="0" value={formData.minStock} onChange={e => setFormData({ ...formData, minStock: e.target.value })} required />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Daily Cons.</Label>
                <Input type="number" placeholder="0" value={formData.dailyConsumption} onChange={e => setFormData({ ...formData, dailyConsumption: e.target.value })} required />
              </div>
              <div className="space-y-2">
                <Label>Lead Time (d)</Label>
                <Input type="number" placeholder="0" value={formData.leadTime} onChange={e => setFormData({ ...formData, leadTime: e.target.value })} required />
              </div>
              <div className="space-y-2">
                <Label>Safety Stocks</Label>
                <Input type="number" placeholder="0" value={formData.safetyStock} onChange={e => setFormData({ ...formData, safetyStock: e.target.value })} required />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Input placeholder="Product details, variants, etc." value={formData.description} onChange={e => setFormData({ ...formData, description: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" className="w-full bg-indigo-600 text-white">Create Item</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
