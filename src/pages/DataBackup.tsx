import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileDown,
  HardDrive,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Staff } from '../types';
import { LOCALES, Language } from '../locales';
import { Clock } from '../rules/clock';
import {
  BackupSnapshot,
  MERGE_COLLECTION_ORDER,
  MergeCollectionName,
  MergePlan,
  formatMergeReportCsv,
  parseSnapshot,
  planMerge
} from '../persistence/snapshot';
import {
  ClearSavedDataResult,
  DownloadBackupResult,
  MergeBackupResult,
  UndoMergeResult,
  useActionGate
} from '../hooks/useInventoryStore';
import { notify } from '../utils/toastBus';
import { StockReconciliationPanel } from '../components/StockReconciliationPanel';

interface DataBackupPageProps {
  currentUser: Staff;
  language: Language;
  storageAvailable: boolean;
  storageKind: 'indexeddb' | 'memory';
  lastSavedAt: string | null;
  lastSavedBytes: number;
  revision: number;
  hasPreviousSnapshot: boolean;
  getCurrentSnapshot: () => BackupSnapshot;
  onDownloadBackup: () => DownloadBackupResult | null;
  onMergeBackup: (
    incoming: BackupSnapshot,
    options?: { confirmedWithoutUndo?: boolean }
  ) => Promise<MergeBackupResult>;
  onUndoMerge: () => Promise<UndoMergeResult>;
  onClearSavedData: () => Promise<ClearSavedDataResult>;
  onNavigateHome: () => void;
}

const COLLECTION_LABELS: Record<MergeCollectionName, string> = {
  categories: 'Categories',
  warehouses: 'Warehouses',
  suppliers: 'Suppliers',
  customers: 'Customers',
  inventory: 'Items',
  stockLevels: 'Stock Levels',
  batches: 'Batches',
  purchaseOrders: 'Purchase Orders',
  salesOrders: 'Sales Orders',
  invoices: 'Invoices',
  payments: 'Payments',
  adjustments: 'Adjustments',
  transfers: 'Stock Transfers',
  orders: 'Production Orders',
  ewayBills: 'E-Way Bills',
  syncStatuses: 'Branch Sync',
  auditLogs: 'Audit Logs'
};

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function interpolate(template: string, params: Record<string, string | number>): string {
  let out = template;
  for (const [k, v] of Object.entries(params)) {
    out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  }
  return out;
}

export default function DataBackupPage({
  currentUser,
  language,
  storageAvailable,
  storageKind,
  lastSavedAt,
  lastSavedBytes,
  revision,
  hasPreviousSnapshot,
  getCurrentSnapshot,
  onDownloadBackup,
  onMergeBackup,
  onUndoMerge,
  onClearSavedData,
  onNavigateHome
}: DataBackupPageProps) {
  const t = LOCALES[language];
  const isAdmin = currentUser.role === 'admin';

  const downloadGate = useActionGate(currentUser, 'downloadBackup', language);
  const mergeGate = useActionGate(currentUser, 'mergeBackup', language);
  const undoGate = useActionGate(currentUser, 'undoMerge', language);
  const clearGate = useActionGate(currentUser, 'clearSavedData', language);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [incomingSnapshot, setIncomingSnapshot] = useState<BackupSnapshot | null>(null);
  const [isMerging, setIsMerging] = useState(false);
  const [postMergeSummary, setPostMergeSummary] = useState<{
    added: number;
    conflicts: number;
    stockKept: number;
  } | null>(null);

  // Extra confirm modal when 'previous' undo snapshot cannot be saved
  const [noUndoModalOpen, setNoUndoModalOpen] = useState(false);

  // Clear saved data confirmation modal
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [isClearing, setIsClearing] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);

  // Close open modals on Escape key
  useEffect(() => {
    if (!clearModalOpen && !noUndoModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (clearModalOpen && !isClearing) {
          setClearModalOpen(false);
          setResetConfirmText('');
        }
        if (noUndoModalOpen && !isMerging) {
          setNoUndoModalOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearModalOpen, isClearing, noUndoModalOpen, isMerging]);

  const currentSnapshot = useMemo(() => getCurrentSnapshot(), [getCurrentSnapshot]);

  const previewPlan: MergePlan | null = useMemo(() => {
    if (!incomingSnapshot) return null;
    return planMerge(currentSnapshot, incomingSnapshot);
  }, [currentSnapshot, incomingSnapshot]);

  const totalRecordsToAdd = previewPlan
    ? previewPlan.totalToAdd + previewPlan.totalLocalStorageAdded
    : 0;

  const collectionCounts = useMemo(() => {
    const d = currentSnapshot.data;
    return [
      { label: 'Items', count: d.inventory.length },
      { label: 'Warehouses', count: d.warehouses.length },
      { label: 'Customers', count: d.customers.length },
      { label: 'Suppliers', count: d.suppliers.length },
      { label: 'Purchase Orders', count: d.purchaseOrders.length },
      { label: 'Sales Orders', count: d.salesOrders.length },
      { label: 'Invoices', count: d.invoices.length },
      { label: 'Payments', count: d.payments.length },
      { label: 'Batches', count: d.batches.length },
      { label: 'Transfers', count: d.transfers.length },
      { label: 'E-Way Bills', count: d.ewayBills.length },
      { label: 'Audit Logs', count: d.auditLogs.length }
    ];
  }, [currentSnapshot]);

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto mt-12">
        <Card className="border-rose-200 bg-rose-50/50 shadow-sm">
          <CardHeader>
            <div className="flex items-center gap-2 text-rose-700">
              <ShieldAlert className="w-6 h-6" />
              <CardTitle>{t['backup.adminOnlyTitle']}</CardTitle>
            </div>
            <CardDescription className="text-rose-800">{t['backup.adminOnlyDesc']}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-slate-700">
              <strong>{currentUser.name}</strong>{' '}
              <Badge variant="outline" className="capitalize font-mono">
                {currentUser.role.replace('_', ' ')}
              </Badge>
            </p>
            <p className="text-xs text-slate-600">{t['backup.adminOnlyHint']}</p>
            <Button onClick={onNavigateHome} variant="outline" className="rounded-xl font-bold text-xs">
              {t['backup.returnHome']}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleDownloadClick = () => {
    const res = onDownloadBackup();
    if (!res) return;
    triggerFileDownload(res.json, res.filename, 'application/json;charset=utf-8');
    notify({
      variant: 'success',
      messageKey: 'backup.downloadSuccess',
      params: { filename: res.filename }
    });
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setPostMergeSummary(null);
    const file = event.target.files?.[0];
    if (!file) return;

    setSelectedFileName(file.name);
    setParseErrors([]);
    setIncomingSnapshot(null);

    try {
      const text = await file.text();
      const parsed = parseSnapshot(text);
      if ('errors' in parsed) {
        setParseErrors(parsed.errors);
        return;
      }
      setIncomingSnapshot(parsed.snapshot);
    } catch (err: unknown) {
      setParseErrors([err instanceof Error ? err.message : 'Unable to read file.']);
    }
  };

  const resetFilePicker = () => {
    setSelectedFileName(null);
    setParseErrors([]);
    setIncomingSnapshot(null);
    setNoUndoModalOpen(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const executeMerge = async (confirmedWithoutUndo: boolean) => {
    if (!incomingSnapshot || !previewPlan) return;
    setIsMerging(true);
    try {
      const result = await onMergeBackup(incomingSnapshot, { confirmedWithoutUndo });
      if (result.ok) {
        setNoUndoModalOpen(false);
        setPostMergeSummary({
          added: result.addedCount,
          conflicts: result.plan.totalConflicts,
          stockKept: result.plan.stockLevelsKeptCurrentCount
        });
        resetFilePicker();
      } else if ('reason' in result && result.reason === 'previous_save_failed') {
        setNoUndoModalOpen(true);
      }
    } finally {
      setIsMerging(false);
    }
  };

  const handleDownloadConflictReport = () => {
    if (!previewPlan || !incomingSnapshot) return;
    const csv = formatMergeReportCsv(previewPlan, {
      createdAt: incomingSnapshot.createdAt,
      appVersion: incomingSnapshot.appVersion,
      schemaVersion: incomingSnapshot.schemaVersion
    });
    const datePart = Clock.getCurrentDateString();
    triggerFileDownload(csv, `invpredict-merge-report-${datePart}.csv`, 'text/csv;charset=utf-8');
  };

  const handleUndoClick = async () => {
    setIsUndoing(true);
    try {
      const res = await onUndoMerge();
      if (res.ok) {
        setPostMergeSummary(null);
        notify({ variant: 'success', messageKey: 'backup.undoSuccess' });
      }
    } finally {
      setIsUndoing(false);
    }
  };

  const handleConfirmClear = async () => {
    if (resetConfirmText.trim() !== 'RESET') return;
    setIsClearing(true);
    try {
      const res = await onClearSavedData();
      if (res.ok) {
        setClearModalOpen(false);
        setResetConfirmText('');
        setPostMergeSummary(null);
        resetFilePicker();
        notify({ variant: 'success', messageKey: 'backup.clearSuccess' });
      }
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <StockReconciliationPanel snapshot={currentSnapshot} language={language} userId={currentUser.id} />
      {/* Status Card */}
      <Card className="border-slate-200 bg-white shadow-sm">
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl shrink-0">
                <HardDrive className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  {t['backup.statusTitle']}
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  {storageAvailable && storageKind === 'indexeddb'
                    ? t['backup.statusSaved']
                    : t['backup.statusInMemoryOnly']}
                </CardDescription>
              </div>
            </div>
            <Badge
              className={
                storageAvailable && storageKind === 'indexeddb'
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200 font-bold w-fit'
                  : 'bg-amber-100 text-amber-800 border-amber-200 font-bold w-fit'
              }
            >
              {storageAvailable && storageKind === 'indexeddb'
                ? t['backup.statusSaved']
                : t['backup.statusNotAvailable']}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {t['backup.lastSavedLabel']}
              </p>
              <p className="text-xs font-bold text-slate-800 mt-1 font-mono break-words">
                {lastSavedAt ? Clock.formatDisplayDateTime(lastSavedAt) : t['backup.notSavedYet']}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {t['backup.approxSizeLabel']}
              </p>
              <p className="text-xs font-bold text-slate-800 mt-1 font-mono">
                {formatByteSize(lastSavedBytes)}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {t['backup.revisionLabel']}
              </p>
              <p className="text-xs font-bold text-slate-800 mt-1 font-mono">#{revision}</p>
            </div>
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
              {t['backup.recordsOverview']}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
              {collectionCounts.map(entry => (
                <div
                  key={entry.label}
                  className="bg-slate-50/70 border border-slate-200/70 rounded-lg px-2.5 py-2 flex items-center justify-between gap-2"
                >
                  <span className="text-[11px] text-slate-600 truncate">{entry.label}</span>
                  <span className="text-xs font-extrabold text-slate-900 font-mono">
                    {entry.count}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Download Backup Card */}
      <Card className="border-slate-200 bg-white shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl shrink-0">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  {t['backup.downloadTitle']}
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  {t['backup.downloadDesc']}
                </CardDescription>
              </div>
            </div>
            <Button
              onClick={handleDownloadClick}
              disabled={!downloadGate.allowed}
              title={downloadGate.allowed ? undefined : downloadGate.reason}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs gap-2 shrink-0"
            >
              <Download className="w-4 h-4" />
              {t['backup.downloadButton']}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5 leading-relaxed">
            {t['backup.downloadNotice']}
          </p>
        </CardContent>
      </Card>

      {/* Add Data From Backup (Non-Destructive Merge) Card */}
      <Card className="border-slate-200 bg-white shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  {t['backup.addFromBackupTitle']}
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  {t['backup.addFromBackupDesc']}
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="hidden"
                aria-label={t['backup.chooseFile']}
              />
              <Button
                type="button"
                variant="outline"
                disabled={!mergeGate.allowed || isMerging}
                title={mergeGate.allowed ? undefined : mergeGate.reason}
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl font-bold text-xs gap-2"
              >
                <Upload className="w-4 h-4" />
                {t['backup.chooseFile']}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {postMergeSummary && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-start gap-3"
            >
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="text-xs text-emerald-900 space-y-1">
                <p className="font-bold">{t['backup.mergeSuccessTitle']}</p>
                <p>
                  {interpolate(t['backup.mergeSuccessSummary'], {
                    added: postMergeSummary.added,
                    conflicts: postMergeSummary.conflicts,
                    stockKept: postMergeSummary.stockKept
                  })}
                </p>
              </div>
            </div>
          )}

          {parseErrors.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-rose-800 font-bold text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {t['backup.fileInvalidTitle']}
                    {selectedFileName ? ` (${selectedFileName})` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={resetFilePicker}
                  className="text-rose-600 hover:text-rose-800 p-1"
                  aria-label={t['backup.clearSelection']}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ul className="list-disc pl-5 text-xs text-rose-700 space-y-1">
                {parseErrors.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {incomingSnapshot && previewPlan && (
            <div className="space-y-4 border border-slate-200 rounded-2xl p-4 bg-slate-50/50">
              {/* Backup Metadata */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    {t['backup.metadataHeading']}
                    {selectedFileName ? ` — ${selectedFileName}` : ''}
                  </p>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 mt-1">
                    <span>
                      <strong>{t['backup.metaCreatedAt']}:</strong>{' '}
                      <span className="font-mono">
                        {Clock.formatDisplayDateTime(incomingSnapshot.createdAt) ||
                          incomingSnapshot.createdAt}
                      </span>
                    </span>
                    <span>
                      <strong>{t['backup.metaAppVersion']}:</strong>{' '}
                      <span className="font-mono">{incomingSnapshot.appVersion}</span>
                    </span>
                    <span>
                      <strong>{t['backup.metaSchemaVersion']}:</strong>{' '}
                      <span className="font-mono">v{incomingSnapshot.schemaVersion}</span>
                    </span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={resetFilePicker}
                  className="text-xs text-slate-500 w-fit"
                >
                  {t['backup.clearSelection']}
                </Button>
              </div>

              {/* Blocking Errors */}
              {previewPlan.blockingErrors.length > 0 && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 space-y-1.5"
                >
                  <div className="flex items-center gap-2 text-rose-800 font-bold text-xs">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{t['backup.blockingErrorsTitle']}</span>
                  </div>
                  <ul className="list-disc pl-5 text-xs text-rose-700 space-y-0.5">
                    {previewPlan.blockingErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Non-blocking Warnings */}
              {previewPlan.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-amber-800 font-bold text-xs">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{t['backup.warningsTitle']}</span>
                  </div>
                  <ul className="list-disc pl-5 text-xs text-amber-800 space-y-0.5">
                    {previewPlan.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Per-Collection Preview Table */}
              <div>
                <p className="text-xs font-bold text-slate-800 mb-2">{t['backup.previewHeading']}</p>
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="text-[11px] font-bold">{t['backup.colCollection']}</TableHead>
                        <TableHead className="text-[11px] font-bold text-right">{t['backup.colToAdd']}</TableHead>
                        <TableHead className="text-[11px] font-bold text-right">{t['backup.colIdentical']}</TableHead>
                        <TableHead className="text-[11px] font-bold text-right">{t['backup.colMatched']}</TableHead>
                        <TableHead className="text-[11px] font-bold text-right">{t['backup.colConflicts']}</TableHead>
                        <TableHead className="text-[11px] font-bold text-right">{t['backup.colCascade']}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {MERGE_COLLECTION_ORDER.map(name => {
                        const col = previewPlan.collections[name];
                        const hasActivity =
                          col.toAdd.length > 0 ||
                          col.identicalCount > 0 ||
                          col.matchedByNaturalKeyCount > 0 ||
                          col.conflicts.length > 0 ||
                          col.skippedCascade.length > 0 ||
                          col.keptCurrentCount > 0;
                        if (!hasActivity) return null;
                        return (
                          <TableRow key={name}>
                            <TableCell className="text-xs font-semibold text-slate-800">
                              {COLLECTION_LABELS[name]}
                            </TableCell>
                            <TableCell className="text-xs text-right font-mono font-bold text-emerald-700">
                              {col.toAdd.length}
                            </TableCell>
                            <TableCell className="text-xs text-right font-mono text-slate-500">
                              {col.identicalCount + col.keptCurrentCount}
                            </TableCell>
                            <TableCell className="text-xs text-right font-mono text-indigo-600">
                              {col.matchedByNaturalKeyCount}
                            </TableCell>
                            <TableCell className="text-xs text-right font-mono text-amber-700">
                              {col.conflicts.length}
                            </TableCell>
                            <TableCell className="text-xs text-right font-mono text-slate-500">
                              {col.skippedCascade.length}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* Kept-current notices */}
              <div className="space-y-1.5 text-xs text-slate-700 bg-white border border-slate-200 rounded-xl p-3">
                {previewPlan.stockLevelsKeptCurrentCount > 0 && (
                  <p>
                    {interpolate(t['backup.stockLevelsKeptNote'], {
                      count: previewPlan.stockLevelsKeptCurrentCount
                    })}
                  </p>
                )}
                {previewPlan.totalLocalStorageAdded > 0 && (
                  <p className="text-emerald-700 font-medium">
                    {interpolate(t['backup.localStorageAddedNote'], {
                      count: previewPlan.totalLocalStorageAdded
                    })}
                  </p>
                )}
                <p className="text-slate-600">{t['backup.protectedKeptNote']}</p>
              </div>

              {/* Conflicts & Download Report */}
              {(previewPlan.conflicts.length > 0 || previewPlan.cascadeSkips.length > 0) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <p className="text-xs font-bold text-amber-900">
                      {t['backup.conflictsTitle']} ({previewPlan.conflicts.length})
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadConflictReport}
                      className="rounded-lg text-[11px] font-bold gap-1.5 w-fit"
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      {t['backup.downloadReport']}
                    </Button>
                  </div>
                  <ul className="space-y-1 text-[11px] text-amber-900 max-h-40 overflow-y-auto">
                    {previewPlan.conflicts.slice(0, 20).map((c, idx) => (
                      <li key={idx} className="font-mono">
                        [{c.collection}] {c.incomingId}: {c.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Confirmation Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200">
                <p className="text-xs font-semibold text-slate-800">
                  {t['backup.confirmStatement']}
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    disabled={
                      !mergeGate.allowed ||
                      isMerging ||
                      previewPlan.blockingErrors.length > 0 ||
                      totalRecordsToAdd === 0
                    }
                    onClick={() => void executeMerge(false)}
                    className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
                  >
                    {totalRecordsToAdd === 0
                      ? t['backup.nothingNewToAdd']
                      : interpolate(t['backup.addRecordsButton'], { count: totalRecordsToAdd })}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Undo Last Merge & Clear Saved Data */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-slate-100 text-slate-700 rounded-xl shrink-0">
                <RotateCcw className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-slate-900">
                  {t['backup.undoTitle']}
                </CardTitle>
                <CardDescription className="text-xs text-slate-500">
                  {t['backup.undoDesc']}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {!hasPreviousSnapshot && (
              <p className="text-xs text-slate-500">{t['backup.undoNotAvailable']}</p>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={!hasPreviousSnapshot || !undoGate.allowed || isUndoing}
              title={undoGate.allowed ? undefined : undoGate.reason}
              onClick={() => void handleUndoClick()}
              className="rounded-xl font-bold text-xs gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              {t['backup.undoButton']}
            </Button>
          </CardContent>
        </Card>

        <Card className="border-rose-200 bg-rose-50/20 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-600 rounded-xl shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-rose-900">
                  {t['backup.clearTitle']}
                </CardTitle>
                <CardDescription className="text-xs text-rose-800/80">
                  {t['backup.clearDesc']}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Button
              type="button"
              variant="outline"
              disabled={!clearGate.allowed}
              title={clearGate.allowed ? undefined : clearGate.reason}
              onClick={() => {
                setResetConfirmText('');
                setClearModalOpen(true);
              }}
              className="rounded-xl border-rose-300 text-rose-700 hover:bg-rose-100 font-bold text-xs gap-2"
            >
              <Trash2 className="w-4 h-4" />
              {t['backup.clearButton']}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Accessible Dialog: Proceed Without Undo */}
      {noUndoModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!isMerging) setNoUndoModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="no-undo-dialog-title"
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-5 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-amber-800">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 id="no-undo-dialog-title" className="text-sm font-bold">
                  {t['backup.noUndoConfirmTitle']}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setNoUndoModalOpen(false)}
                disabled={isMerging}
                aria-label={t.closeDialog}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {t['backup.noUndoConfirmBody']}
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isMerging}
                onClick={() => setNoUndoModalOpen(false)}
                className="rounded-xl text-xs"
              >
                {t['backup.clearSelection']}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={isMerging}
                onClick={() => void executeMerge(true)}
                className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold"
              >
                {t['backup.noUndoConfirmButton']}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Accessible Dialog: Confirm Clear Saved Data (Type RESET) */}
      {clearModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!isClearing) {
              setClearModalOpen(false);
              setResetConfirmText('');
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-data-dialog-title"
            className="w-full max-w-md rounded-2xl bg-white border border-rose-200 shadow-xl p-5 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-rose-700">
                <Database className="w-5 h-5 shrink-0" />
                <h3 id="clear-data-dialog-title" className="text-sm font-bold">
                  {t['backup.clearDialogTitle']}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setClearModalOpen(false);
                  setResetConfirmText('');
                }}
                disabled={isClearing}
                aria-label={t.closeDialog}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">{t['backup.clearDialogBody']}</p>
            <div className="space-y-1.5">
              <label
                htmlFor="reset-confirm-input"
                className="block text-[11px] font-bold text-slate-700"
              >
                {t['backup.clearInputLabel']}
              </label>
              <Input
                id="reset-confirm-input"
                value={resetConfirmText}
                onChange={e => setResetConfirmText(e.target.value)}
                placeholder="RESET"
                autoComplete="off"
                className="rounded-xl font-mono text-xs"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isClearing}
                onClick={() => {
                  setClearModalOpen(false);
                  setResetConfirmText('');
                }}
                className="rounded-xl text-xs"
              >
                {t['backup.clearSelection']}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={resetConfirmText.trim() !== 'RESET' || isClearing}
                onClick={() => void handleConfirmClear()}
                className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                {t['backup.clearConfirmButton']}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
