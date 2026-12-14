import React, { useState, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  Barcode,
  FolderArchive,
  FolderTree,
  Layers3,
  Pencil,
  Printer,
  Package,
  Search,
  Trash2,
  UploadCloud,
  X
} from 'lucide-react';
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
import { ItemClassificationDialog } from '../components/shared/ItemClassificationFields';
import { CategoryManagement } from '../components/CategoryManagement';
import { UpdateStockDialog } from '../components/shared/UpdateStockDialog';
import { BarcodeDisplay } from '../components/shared/BarcodeDisplay';
import { BarcodeModal } from '../components/shared/BarcodeModal';
import { PrintLabelsDialog } from '../components/shared/PrintLabelsDialog';
import {
  Category,
  InventoryItem,
  PurchaseOrder,
  SalesOrder,
  Staff,
  Warehouse
} from '../types';
import { LOCALES, Language, tText } from '../locales';
import { TaxSettings } from '../rules/tax';
import { AuditLogWriter, can, getPermissionDeniedTooltip, guardAction } from '../rules/permissions';
import { isOutdatedGstRate, GST_ACCOUNTANT_CONFIRMATION_NOTE } from '../rules/gstRates';
import { useActionGate } from '../hooks/useInventoryStore';
import { buildBarcodesZip, triggerBlobDownload } from '../utils/barcodeRendering';
import { notify } from '../utils/toastBus';
import {
  allCategories, isActiveCategory, matchesClassification, uncategorized,
  type CategorySaveResult, type ItemClassification
} from '../rules/itemCategories';

export default function ItemMasterPage({
  inventory,
  categories,
  warehouses,
  currentUser,
  searchQuery,
  onClearSearch,
  onSearchChange,
  onUpdateStock,
  onAddItem,
  canManageCategories,
  onSaveCategory,
  onClassifyItem,
  onStockAllocation,
  onBulkImport,
  onDeleteItem,
  salesOrders,
  purchaseOrders,
  addAuditLog,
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
  onSearchChange: (query: string) => void;
  onUpdateStock: (id: string, stock: number) => void;
  onAddItem: (item: InventoryItem) => boolean | void;
  canManageCategories: boolean;
  onSaveCategory: (category: Category, editing: boolean) => Promise<CategorySaveResult>;
  onClassifyItem: (item: InventoryItem, value: ItemClassification) => Promise<CategorySaveResult>;
  onStockAllocation?: (itemId: string, trigger: HTMLElement) => void;
  onBulkImport: React.ComponentProps<typeof BulkImportModal>['onImportComplete'];
  onDeleteItem: (id: string) => void;
  salesOrders?: ReadonlyArray<SalesOrder>;
  purchaseOrders?: ReadonlyArray<PurchaseOrder>;
  addAuditLog?: AuditLogWriter;
  language?: Language;
  developerToolsEnabled?: boolean;
  taxSettings?: TaxSettings;
}) {
  const t = LOCALES[language];
  const [managingCategories, setManagingCategories] = useState(false);
  const [classificationItem, setClassificationItem] = useState<InventoryItem>();
  const manageButton = useRef<HTMLButtonElement>(null);
  const [classificationFilter, setClassificationFilter] = useState({ category: allCategories, subcategory: '' });
  const [importOpen, setImportOpen] = useState(false);
  const [onlyOutdatedGst, setOnlyOutdatedGst] = useState(false);
  const [barcodeModalItem, setBarcodeModalItem] = useState<InventoryItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [printLabelsOpen, setPrintLabelsOpen] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);

  const canEdit = can(currentUser, 'editInventory');
  const editTooltip = getPermissionDeniedTooltip('editInventory', language);
  const exportGate = useActionGate(currentUser, 'exportBarcodeLabels', language);
  const categoryById = useMemo(() => new Map(categories.map(category => [category.id, category])), [categories]);
  const rootCategories = useMemo(() => categories.filter(category => !category.parentId), [categories]);
  const rootIds = useMemo(() => new Set(rootCategories.map(category => category.id)), [rootCategories]);
  const selectedRoot = classificationFilter.category.startsWith('id:') ? classificationFilter.category.slice(3) : '';

  const outdatedGstCount = useMemo(
    () => inventory.filter(item => isOutdatedGstRate(item.gstRate)).length,
    [inventory]
  );

  const filteredInventory = useMemo(
    () =>
      inventory.filter(item => {
        const matchesSearch =
          !searchQuery ||
          item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          item.sku.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (item.barcode && item.barcode.toLowerCase().includes(searchQuery.toLowerCase()));
        const matchesGstFilter = !onlyOutdatedGst || isOutdatedGstRate(item.gstRate);
        return matchesSearch && matchesGstFilter && matchesClassification(item, classificationFilter, rootIds);
      }),
    [inventory, searchQuery, onlyOutdatedGst, classificationFilter, rootIds]
  );

  const selectedItems = useMemo(
    () => inventory.filter(item => selectedIds.has(item.id)),
    [inventory, selectedIds]
  );

  const allFilteredSelected =
    filteredInventory.length > 0 && filteredInventory.every(item => selectedIds.has(item.id));

  const toggleSelectAllFiltered = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const item of filteredInventory) {
          next.delete(item.id);
        }
      } else {
        for (const item of filteredInventory) {
          next.add(item.id);
        }
      }
      return next;
    });
  };

  const toggleSelectRow = (itemId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  };

  const handleOpenPrintLabels = () => {
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }
    if (selectedItems.length === 0) {
      notify({ variant: 'info', messageKey: 'toast.barcode.selectItemsFirst' });
      return;
    }
    setPrintLabelsOpen(true);
  };

  const handleDownloadAllBarcodesZip = async () => {
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }
    if (filteredInventory.length === 0) {
      notify({ variant: 'info', messageKey: 'toast.barcode.noItemsToExport' });
      return;
    }

    setIsExportingZip(true);
    try {
      const result = await buildBarcodesZip(filteredInventory, {
        kind: 'barcode',
        fileFormat: 'png'
      });
      if (result.exportedCount === 0) {
        notify({ variant: 'warning', messageKey: 'toast.barcode.noItemsToExport' });
        return;
      }
      triggerBlobDownload(result.blob, 'invpredict-barcodes.zip');
      notify({
        variant: 'success',
        messageKey: 'toast.barcode.zipDownloaded',
        params: { count: result.exportedCount }
      });
    } catch {
      notify({ variant: 'error', messageKey: 'toast.barcode.exportFailed' });
    } finally {
      setIsExportingZip(false);
    }
  };

  if (managingCategories) {
    return <CategoryManagement categories={categories} inventory={inventory} language={language}
      canManage={canManageCategories} onSave={onSaveCategory} onBack={() => {
        setManagingCategories(false);
        requestAnimationFrame(() => manageButton.current?.focus());
      }} />;
  }

  return (
    <div className="inv-inventory">
      <section className="inv-inventory-banner" aria-labelledby="item-master-title">
        <div className="inv-inventory-heading">
          <div>
            <h2 id="item-master-title"><Package size={24} aria-hidden="true" /> {tText('Item Master List', language)}</h2>
            <p>{tText('Manage your item master, SKUs, and categories.', language)}</p>
          </div>
          <div className="inv-inventory-primary">
          <Button ref={manageButton} type="button" variant="outline" onClick={() => setManagingCategories(true)}>
            <FolderTree aria-hidden="true" />{t['categories.manage']}
          </Button>
          {canEdit ? (
            <Button
              onClick={() => setImportOpen(true)}
              variant="outline"
              className="inv-import-button"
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
          </div>
        </div>
        <div className="inv-inventory-filters">
          <div className="inv-inventory-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" aria-label={language === 'ta' ? 'பொருட்களைத் தேடு' : 'Search items'}
              placeholder={language === 'ta' ? 'பொருட்களைத் தேடு…' : 'Search by item, SKU or barcode…'}
              value={searchQuery} onChange={event => onSearchChange(event.target.value)} />
            {searchQuery && (
              <button type="button" onClick={onClearSearch} aria-label={language === 'ta' ? 'தேடலை அழி' : 'Clear search'}>
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <select aria-label={t['categories.category']} value={classificationFilter.category}
            className="h-9 max-w-full rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-900"
            onChange={event => setClassificationFilter({ category: event.target.value, subcategory: '' })}>
            <option value={allCategories}>{t['categories.all']}</option>
            <option value={uncategorized}>{t['categories.uncategorized']}</option>
            {rootCategories.map(category => (
              <option key={category.id} value={'id:' + category.id}>
                {category.name}{category.active === false ? ' · ' + t['categories.archived'] : ''}
              </option>
            ))}
          </select>
          {selectedRoot && (
            <select aria-label={t['categories.subcategory']} value={classificationFilter.subcategory}
              className="h-9 max-w-full rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-900"
              onChange={event => setClassificationFilter({ ...classificationFilter, subcategory: event.target.value })}>
              <option value="">{t['categories.allSubcategories']}</option>
              {categories.filter(row => row.parentId === selectedRoot).map(row => (
                <option key={row.id} value={row.id}>
                  {row.name}{isActiveCategory(row, categories) ? '' : ' · ' + t['categories.archived']}
                </option>
              ))}
            </select>
          )}
          <Button
            type="button"
            aria-pressed={onlyOutdatedGst}
            variant={onlyOutdatedGst ? 'default' : 'outline'}
            size="sm"
            onClick={() => setOnlyOutdatedGst(prev => !prev)}
            className={`inv-gst-filter rounded-xl text-xs font-semibold ${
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
      </section>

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


      <Card className="inv-inventory-card">
        <CardHeader className="inv-inventory-tools">
          <div>
            <CardTitle>{language === 'ta' ? 'பொருட்கள்' : 'Items'}</CardTitle>
            <CardDescription>{GST_ACCOUNTANT_CONFIRMATION_NOTE}</CardDescription>
          </div>
          <div className="inv-inventory-bulk">
          {exportGate.allowed ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={handleOpenPrintLabels}
                className="border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl font-bold shadow-2xs text-xs"
              >
                <Printer className="mr-1.5 h-4 w-4 text-indigo-600" />
                {t['barcode.printLabelsButton']}
                {selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={isExportingZip || filteredInventory.length === 0}
                onClick={() => void handleDownloadAllBarcodesZip()}
                className="border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl font-bold shadow-2xs text-xs"
              >
                <FolderArchive className="mr-1.5 h-4 w-4 text-indigo-600" />
                {isExportingZip ? t['barcode.buildingZip'] : t['barcode.downloadAllZip']}
              </Button>
            </>
          ) : (
            <div title={exportGate.reason} className="relative group inline-flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled
                className="rounded-xl border-dashed border-slate-300 text-slate-400 cursor-not-allowed opacity-60 text-xs"
              >
                <Printer className="mr-1.5 h-4 w-4" />
                {t['barcode.printLabelsButton']}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled
                className="rounded-xl border-dashed border-slate-300 text-slate-400 cursor-not-allowed opacity-60 text-xs"
              >
                <FolderArchive className="mr-1.5 h-4 w-4" />
                {t['barcode.downloadAllZip']}
              </Button>
              <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                {exportGate.reason}
              </div>
            </div>
          )}

          </div>
        </CardHeader>
        <CardContent className="inv-inventory-table">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAllFiltered}
                    aria-label={t['barcode.selectAllAria']}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  />
                </TableHead>
                <TableHead>{tText('Item Name', language)}</TableHead>
                <TableHead>{tText('SKU / Barcode', language)}</TableHead>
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
                  <TableCell colSpan={8} className="h-32 text-center text-gray-500">
                    {onlyOutdatedGst
                      ? (language === 'ta' ? 'காலாவதியான GST விகிதம் கொண்ட பொருட்கள் இல்லை.' : 'No items have an outdated GST rate.')
                      : (language === 'ta' ? 'தேடலுக்கு பொருந்தும் பொருட்கள் எதுவும் இல்லை.' : 'No items found matching your search.')}
                  </TableCell>
                </TableRow>
              ) : (
                filteredInventory.map(item => {
                  const outdatedGst = isOutdatedGstRate(item.gstRate);
                  const isSelected = selectedIds.has(item.id);
                  return (
                    <TableRow key={item.id} className={isSelected ? 'bg-indigo-50/40' : undefined}>
                      <TableCell>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectRow(item.id)}
                          aria-label={`${t['barcode.selectItemAria']} ${item.name}`}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                      </TableCell>
                      <TableCell className="inv-product-name">
                        <span><Package size={17} aria-hidden="true" /></span>{item.name}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          <p className="font-mono text-xs text-gray-500">{item.sku}</p>
                          <BarcodeDisplay
                            value={item.barcode || 'N/A'}
                            onClick={() => setBarcodeModalItem(item)}
                          />
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="bg-gray-50">
                          {categoryById.get(String(item.categoryId))?.name || t['categories.uncategorized']}
                        </Badge>
                        {categoryById.get(item.subcategoryId ?? '') && (
                          <p className="mt-1 text-xs text-slate-600">{categoryById.get(item.subcategoryId ?? '')?.name}</p>
                        )}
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
                        <div className="flex justify-end items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setBarcodeModalItem(item)}
                            className="h-8 rounded-lg text-xs font-semibold border-slate-200 text-slate-700 hover:text-indigo-700 hover:border-indigo-200 hover:bg-indigo-50"
                          >
                            <Barcode className="w-3.5 h-3.5 mr-1" />
                            {t['barcode.actionButton']}
                          </Button>
                          {onStockAllocation && (
                            <Button type="button" variant="outline" size="icon"
                              aria-label={t['stockAllocation.title'] + ' · ' + item.name}
                              title={t['stockAllocation.title']}
                              onClick={event => onStockAllocation(item.id, event.currentTarget)}>
                              <Layers3 size={16} aria-hidden="true" />
                            </Button>
                          )}
                          {canManageCategories && (
                            <Button type="button" variant="outline" size="icon" onClick={() => setClassificationItem(item)}
                              aria-label={t['categories.classify'] + ' · ' + item.name} title={t['categories.classify']}>
                              <Pencil size={16} aria-hidden="true" />
                            </Button>
                          )}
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
          <div className="inv-inventory-count">
            {filteredInventory.length.toLocaleString()} / {inventory.length.toLocaleString()} {language === 'ta' ? 'பொருட்கள்' : 'items'}
          </div>
        </CardContent>
      </Card>

      {classificationItem && canManageCategories && (
        <ItemClassificationDialog item={classificationItem} categories={categories} language={language}
          onSave={onClassifyItem} onClose={() => setClassificationItem(undefined)} />
      )}
      <BarcodeModal
        item={barcodeModalItem}
        onClose={() => setBarcodeModalItem(null)}
        currentUser={currentUser}
        language={language}
        salesOrders={salesOrders}
        purchaseOrders={purchaseOrders}
        addAuditLog={addAuditLog}
      />

      <PrintLabelsDialog
        open={printLabelsOpen}
        onOpenChange={setPrintLabelsOpen}
        items={selectedItems}
        currentUser={currentUser}
        language={language}
        salesOrders={salesOrders}
        purchaseOrders={purchaseOrders}
        addAuditLog={addAuditLog}
      />
    </div>
  );
}
