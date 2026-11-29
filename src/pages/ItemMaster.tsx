import React, { useState, useMemo } from 'react';
import { AlertTriangle, X, UploadCloud, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import BulkImportModal from '../components/BulkImportModal';
import { AddItemDialog } from '../components/shared/AddItemDialog';
import { UpdateStockDialog } from '../components/shared/UpdateStockDialog';
import { BarcodeDisplay } from '../components/shared/BarcodeDisplay';
import { Category, InventoryItem, Staff, Warehouse } from '../types';
import { Language, tText } from '../locales';
import { TaxSettings } from '../rules/tax';
import { can, getPermissionDeniedTooltip } from '../rules/permissions';
import { isOutdatedGstRate, GST_ACCOUNTANT_CONFIRMATION_NOTE } from '../rules/gstRates';

export default function ItemMasterPage({
  inventory,
  categories,
  warehouses,
  currentUser,
  searchQuery,
  onClearSearch,
  onUpdateStock,
  onAddItem,
  onBulkImport,
  onDeleteItem,
  language = 'en',
  developerToolsEnabled = false,
  taxSettings
}: {
  inventory: InventoryItem[];
  categories: Category[];
  warehouses: Warehouse[];
  currentUser: Staff;
  searchQuery: string;
  onClearSearch: () => void;
  onUpdateStock: (id: string, stock: number) => void;
  onAddItem: (item: InventoryItem) => void;
  onBulkImport: React.ComponentProps<typeof BulkImportModal>['onImportComplete'];
  onDeleteItem: (id: string) => void;
  language?: Language;
  developerToolsEnabled?: boolean;
  taxSettings?: TaxSettings;
}) {
  const [importOpen, setImportOpen] = useState(false);
  const [onlyOutdatedGst, setOnlyOutdatedGst] = useState(false);
  const canEdit = can(currentUser, 'editInventory');
  const editTooltip = getPermissionDeniedTooltip('editInventory', language);

  const outdatedGstCount = useMemo(
    () => inventory.filter(item => isOutdatedGstRate(item.gstRate)).length,
    [inventory]
  );

  const filteredInventory = inventory.filter(item => {
    const matchesSearch =
      !searchQuery ||
      item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.sku.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (item.barcode && item.barcode.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesGstFilter = !onlyOutdatedGst || isOutdatedGstRate(item.gstRate);
    return matchesSearch && matchesGstFilter;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {searchQuery && (
            <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-100 px-4 py-2 rounded-xl">
              <span className="text-sm font-medium text-indigo-700">{language === 'ta' ? 'வடிகட்டப்பட்டது:' : 'Filtering by:'} <span className="font-bold">{searchQuery}</span></span>
              <button
                onClick={onClearSearch}
                className="ml-2 p-1 hover:bg-indigo-100 rounded-full text-indigo-600"
              >
                <X size={14} />
              </button>
            </div>
          )}
          <Button
            type="button"
            variant={onlyOutdatedGst ? 'default' : 'outline'}
            size="sm"
            onClick={() => setOnlyOutdatedGst(prev => !prev)}
            className={`rounded-xl text-xs font-semibold ${
              onlyOutdatedGst
                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                : outdatedGstCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <AlertTriangle className="mr-1.5 h-3.5 w-3.5" />
            {language === 'ta' ? 'காலாவதியான GST விகிதம்' : 'Outdated GST rate'} ({outdatedGstCount})
          </Button>
        </div>
        <div className="flex items-center gap-2.5">
          {canEdit ? (
            <Button
              onClick={() => setImportOpen(true)}
              variant="outline"
              className="border-indigo-200 text-indigo-700 hover:bg-indigo-50 hover:text-indigo-800 rounded-xl font-bold shadow-2xs"
            >
              <UploadCloud className="mr-2 h-4 w-4 text-indigo-600" /> {language === 'ta' ? 'இறக்குமதி' : 'Import'}
            </Button>
          ) : (
            <div title={editTooltip} className="relative group inline-block">
              <Button
                variant="outline"
                disabled
                className="rounded-xl border-dashed border-slate-300 text-slate-400 cursor-not-allowed opacity-60"
              >
                <UploadCloud className="mr-2 h-4 w-4" /> {language === 'ta' ? 'இறக்குமதி' : 'Import'}
              </Button>
              <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                {editTooltip}
              </div>
            </div>
          )}
          <AddItemDialog onAdd={onAddItem} categories={categories} currentUser={currentUser} language={language} />
          <BulkImportModal
            open={importOpen}
            onOpenChange={setImportOpen}
            inventory={inventory}
            categories={categories}
            warehouses={warehouses}
            currentUser={currentUser}
            language={language}
            developerToolsEnabled={developerToolsEnabled}
            taxSettings={taxSettings}
            onImportComplete={onBulkImport}
          />
        </div>
      </div>

      <Card className="shadow-sm border-gray-200">
        <CardHeader>
          <CardTitle>{tText('Item Master List', language)}</CardTitle>
          <CardDescription>
            {tText('Manage your item master, SKUs, and categories.', language)} {GST_ACCOUNTANT_CONFIRMATION_NOTE}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tText('SKU / Barcode', language)}</TableHead>
                <TableHead>{tText('Item Name', language)}</TableHead>
                <TableHead>{tText('Category', language)}</TableHead>
                <TableHead>{language === 'ta' ? 'GST விகிதம்' : 'GST Rate'}</TableHead>
                <TableHead>{language === 'ta' ? 'தற்போதைய இருப்பு' : 'Stock Level'}</TableHead>
                <TableHead>{language === 'ta' ? 'பாதுகாப்பு வரம்பு' : 'Min Stock'}</TableHead>
                <TableHead className="text-right">{tText('Actions', language)}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredInventory.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-32 text-center text-gray-500">
                    {onlyOutdatedGst
                      ? (language === 'ta' ? 'காலாவதியான GST விகிதம் கொண்ட பொருட்கள் இல்லை.' : 'No items have an outdated GST rate.')
                      : (language === 'ta' ? 'தேடலுக்கு பொருந்தும் பொருட்கள் எதுவும் இல்லை.' : 'No items found matching your search.')}
                  </TableCell>
                </TableRow>
              ) : (
                filteredInventory.map(item => {
                  const outdatedGst = isOutdatedGstRate(item.gstRate);
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        <div className="space-y-1">
                          <p className="font-mono text-xs text-gray-500">{item.sku}</p>
                          <BarcodeDisplay value={item.barcode || 'N/A'} />
                        </div>
                      </TableCell>
                      <TableCell className="font-medium">{item.name}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="bg-gray-50">
                          {categories.find(c => c.id === item.categoryId)?.name || 'Uncategorized'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-slate-700">
                            {item.gstRate ?? 18}%
                          </span>
                          {outdatedGst && (
                            <Badge
                              variant="outline"
                              className="bg-amber-50 text-amber-800 border-amber-300 text-[10px] font-semibold"
                              title={GST_ACCOUNTANT_CONFIRMATION_NOTE}
                            >
                              Outdated rate - review
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className={`w-2 h-2 rounded-full ${
                            item.currentStock < item.minStock ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]' :
                            item.currentStock < item.minStock * 1.5 ? 'bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.5)]' :
                            'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.5)]'
                          }`} />
                          <span className={`font-bold ${
                            item.currentStock < item.minStock ? 'text-red-600' :
                            item.currentStock < item.minStock * 1.5 ? 'text-orange-600' :
                            'text-green-600'
                          }`}>
                            {item.currentStock}
                          </span>
                          <span className="text-xs text-gray-400">{item.unit}</span>
                        </div>
                      </TableCell>
                      <TableCell>{item.minStock}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          {canEdit ? (
                            <>
                              <UpdateStockDialog item={item} onUpdate={onUpdateStock} />
                              <Button variant="ghost" size="icon" className="text-red-500 hover:text-red-700 hover:bg-red-50" onClick={() => onDeleteItem(item.id)}>
                                <Trash2 size={16} />
                              </Button>
                            </>
                          ) : (
                            <div className="relative group inline-block" title={editTooltip}>
                              <Button variant="ghost" size="icon" disabled className="text-slate-300 cursor-not-allowed opacity-50">
                                <Trash2 size={16} />
                              </Button>
                            </div>
                          )}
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
    </div>
  );
}
