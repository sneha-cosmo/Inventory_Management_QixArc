import React, { useState, useMemo } from 'react';
import { Clock } from '../rules/clock';
import { 
  Receipt, 
  Download, 
  CheckCircle2, 
  FileSpreadsheet, 
  FileJson, 
  ShieldCheck, 
  ArrowUpRight, 
  ArrowDownRight,
  FileCheck2,
  AlertTriangle
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { InventoryItem, Customer, SalesOrder, Invoice, PurchaseOrder, Supplier, Staff } from '../types';
import { Language, LOCALES } from '../locales';
import {
  buildGstr1SlabBreakdown,
  buildGstr1HsnSummary,
  getCurrentValidGstRates,
  getInvoiceEffectiveLines,
  GST_ACCOUNTANT_CONFIRMATION_NOTE
} from '../rules/gstRates';
import { guardAction } from '../rules/permissions';
import { resolveOfficialGstUqc, validateGstin, validateHsnCode } from '../rules/tax';
import { useActionGate } from '../hooks/useInventoryStore';

interface EasyTaxFilingPanelProps {
  inventory: InventoryItem[];
  customers: Customer[];
  salesOrders: SalesOrder[];
  invoices: Invoice[];
  purchaseOrders: PurchaseOrder[];
  suppliers: Supplier[];
  language: Language;
  currentUser?: Staff;
  addAuditLog: (action: string, model: string, id: string, notes: string) => void;
}

export default function EasyTaxFilingPanel({
  inventory,
  customers,
  salesOrders,
  invoices,
  purchaseOrders,
  suppliers,
  language,
  currentUser,
  addAuditLog
}: EasyTaxFilingPanelProps) {
  const simulateFilingGate = useActionGate(currentUser, 'simulateGstFiling', language);
  const [selectedPeriod, setSelectedPeriod] = useState<string>(() => Clock.getCurrentYearMonth());
  const [activeSubTab, setActiveSubTab] = useState<'b2b' | 'b2c' | 'hsn' | 'itc' | 'summary'>('summary');
  const [searchQuery, setSearchQuery] = useState('');
  const [filingStatus, setFilingStatus] = useState<'draft' | 'validated' | 'filed'>('validated');
  const [showSuccessNotification, setShowSuccessNotification] = useState<string | null>(null);

  const periodOptions = useMemo(() => {
    const recent = Clock.getRecentMonths(6);
    return recent.map((m, idx) => ({
      value: m.key,
      label: idx === recent.length - 1 ? `${m.label} (Active)` : m.label
    }));
  }, []);

  // Map customers and items by ID
  const customerMap = useMemo(() => new Map(customers.map(c => [c.id, c])), [customers]);
  const inventoryMap = useMemo(() => new Map(inventory.map(i => [i.id, i])), [inventory]);
  const salesOrderMap = useMemo(() => new Map(salesOrders.map(so => [so.id, so])), [salesOrders]);

  // Calculations for Sales Invoices (Outward supplies)
  const salesInvoiceCalculations = useMemo(() => {
    return invoices
      .filter(inv => inv.orderType === 'sales')
      .map(inv => {
        const order = salesOrderMap.get(inv.orderId);
        const customer = order ? customerMap.get(order.customerId) : undefined;
        const customerState = customer?.state || 'Maharashtra';
        const isIntraState = customerState.toLowerCase() === 'maharashtra';
        
        const taxableAmount = inv.taxableAmount ?? (order 
          ? order.items.reduce((sum, item) => sum + (item.quantity * item.rate), 0)
          : inv.totalAmount / 1.18);

        const totalTax = inv.totalAmount - taxableAmount;
        const cgst = inv.cgst ?? (isIntraState ? totalTax / 2 : 0);
        const sgst = inv.sgst ?? (isIntraState ? totalTax / 2 : 0);
        const igst = inv.igst ?? (!isIntraState ? totalTax : 0);

        const isB2B = Boolean(customer?.gstin && customer.gstin.trim().length >= 10);

        return {
          invoice: inv,
          order,
          customer,
          customerState,
          isIntraState,
          isB2B,
          taxableAmount,
          cgst,
          sgst,
          igst,
          totalTax: cgst + sgst + igst,
          totalAmount: inv.totalAmount,
          gstin: customer?.gstin || 'Unregistered',
          customerName: customer?.name || order?.customerName || 'Unknown Customer'
        };
      });
  }, [invoices, salesOrderMap, customerMap]);

  // Calculations for Purchase Orders (Inward supplies / Input Tax Credit - ITC)
  const itcCalculations = useMemo(() => {
    return purchaseOrders
      .filter(po => po.status === 'received' || po.status === 'pending')
      .map(po => {
        const supplier = suppliers.find(s => s.id === po.supplierId);
        let taxable = 0;
        let taxAmount = 0;
        if (po.items && po.items.length > 0) {
          for (const poItem of po.items) {
            const invItem = inventoryMap.get(poItem.itemId);
            const rate = invItem?.gstRate ?? 18;
            const lineVal = poItem.quantity * poItem.rate;
            taxable += lineVal;
            taxAmount += (lineVal * rate) / 100;
          }
        } else {
          taxable = po.totalAmount;
          taxAmount = 0;
        }
        const cgst = taxAmount / 2;
        const sgst = taxAmount / 2;

        return {
          po,
          supplier,
          supplierName: supplier?.name || 'Authorized Supplier',
          taxableAmount: taxable,
          cgst,
          sgst,
          igst: 0,
          totalTax: taxAmount,
          totalAmount: po.totalAmount
        };
      });
  }, [purchaseOrders, suppliers, inventoryMap]);

  // Aggregate Totals
  const totals = useMemo(() => {
    const totalTaxable = salesInvoiceCalculations.reduce((acc, curr) => acc + curr.taxableAmount, 0);
    const totalCGST = salesInvoiceCalculations.reduce((acc, curr) => acc + curr.cgst, 0);
    const totalSGST = salesInvoiceCalculations.reduce((acc, curr) => acc + curr.sgst, 0);
    const totalIGST = salesInvoiceCalculations.reduce((acc, curr) => acc + curr.igst, 0);
    const outputTax = totalCGST + totalSGST + totalIGST;

    const itcCGST = itcCalculations.reduce((acc, curr) => acc + curr.cgst, 0);
    const itcSGST = itcCalculations.reduce((acc, curr) => acc + curr.sgst, 0);
    const itcIGST = itcCalculations.reduce((acc, curr) => acc + curr.igst, 0);
    const inputTaxCredit = itcCGST + itcSGST + itcIGST;

    const netPayable = Math.max(0, outputTax - inputTaxCredit);

    const b2bInvoices = salesInvoiceCalculations.filter(i => i.isB2B);
    const b2cInvoices = salesInvoiceCalculations.filter(i => !i.isB2B);

    return {
      totalTaxable,
      totalCGST,
      totalSGST,
      totalIGST,
      outputTax,
      inputTaxCredit,
      itcCGST,
      itcSGST,
      itcIGST,
      netPayable,
      b2bCount: b2bInvoices.length,
      b2cCount: b2cInvoices.length,
      totalInvoicesCount: salesInvoiceCalculations.length
    };
  }, [salesInvoiceCalculations, itcCalculations]);

  // HSN Wise Aggregation (computed from stored invoice lines)
  const hsnSummary = useMemo(
    () => buildGstr1HsnSummary(invoices, salesOrders, inventory, customers),
    [invoices, salesOrders, inventory, customers]
  );

  // Tax Slab Breakdown (dynamically derived from rates actually present on documents)
  const slabBreakdown = useMemo(
    () => buildGstr1SlabBreakdown(invoices, salesOrders, inventory, customers),
    [invoices, salesOrders, inventory, customers]
  );

  const currentValidSlabsText = useMemo(
    () => getCurrentValidGstRates().map(r => `${r}%`).join(', '),
    []
  );

  const localAuditSummary = useMemo(() => {
    const b2bRows = salesInvoiceCalculations.filter(c => c.isB2B);
    const invalidB2bGstins = b2bRows.filter(c => !validateGstin(c.gstin).valid);
    const missingOrShortHsn = hsnSummary.filter(h => !validateHsnCode(h.hsnCode, 4).valid);
    const missingStateInvoices = salesInvoiceCalculations.filter(c => !c.customerState || !c.customerState.trim());
    const checksPassed =
      (invalidB2bGstins.length === 0 ? 1 : 0) +
      (missingOrShortHsn.length === 0 ? 1 : 0) +
      (missingStateInvoices.length === 0 ? 1 : 0);
    return {
      b2bTotal: b2bRows.length,
      invalidB2bGstinsCount: invalidB2bGstins.length,
      gstinOk: invalidB2bGstins.length === 0,
      hsnTotal: hsnSummary.length,
      invalidHsnCount: missingOrShortHsn.length,
      hsnOk: missingOrShortHsn.length === 0,
      placeOfSupplyOk: missingStateInvoices.length === 0,
      checksPassed,
      totalChecks: 3,
      passPct: Math.round((checksPassed / 3) * 100)
    };
  }, [salesInvoiceCalculations, hsnSummary]);

  // Download GSTR-1 JSON Payload
  const handleDownloadJson = () => {
    const payload = {
      _simulationNotice: "SIMULATED GSTR-1 DRAFT — NOT VERIFIED BY OR SUBMITTED TO GSTN PORTAL. Confirm with your accountant before filing.",
      gstin: "27AAAAA0000A1Z2", // Demo GSTIN (valid mod-36 check digit)
      fp: selectedPeriod.replace('-', ''),
      version: "GSTR1_3.0_DRAFT",
      draftHashStatus: "LOCAL_DRAFT_UNVERIFIED",
      b2b: salesInvoiceCalculations.filter(i => i.isB2B).map(row => {
        const lines = getInvoiceEffectiveLines(row.invoice, row.order, inventoryMap, row.isIntraState);
        const byRate = new Map<number, { txval: number; iamt: number; camt: number; samt: number }>();
        for (const line of lines) {
          const cur = byRate.get(line.gstRate) || { txval: 0, iamt: 0, camt: 0, samt: 0 };
          cur.txval += line.taxableAmount;
          cur.iamt += line.igst;
          cur.camt += line.cgst;
          cur.samt += line.sgst;
          byRate.set(line.gstRate, cur);
        }
        return {
          ctin: row.gstin,
          inv: [{
            inum: row.invoice.id,
            idt: row.invoice.date,
            val: Number(row.totalAmount.toFixed(2)),
            pos: row.isIntraState ? "27" : "29",
            rchrg: "N",
            inv_typ: "R",
            itms: Array.from(byRate.entries()).map(([rt, vals], idx) => ({
              num: idx + 1,
              itm_det: {
                rt,
                txval: Number(vals.txval.toFixed(2)),
                iamt: Number(vals.iamt.toFixed(2)),
                camt: Number(vals.camt.toFixed(2)),
                samt: Number(vals.samt.toFixed(2)),
                csamt: 0
              }
            }))
          }]
        };
      }),
      b2cs: salesInvoiceCalculations.filter(i => !i.isB2B).flatMap(row => {
        const lines = getInvoiceEffectiveLines(row.invoice, row.order, inventoryMap, row.isIntraState);
        const byRate = new Map<number, { txval: number; iamt: number; camt: number; samt: number }>();
        for (const line of lines) {
          const cur = byRate.get(line.gstRate) || { txval: 0, iamt: 0, camt: 0, samt: 0 };
          cur.txval += line.taxableAmount;
          cur.iamt += line.igst;
          cur.camt += line.cgst;
          cur.samt += line.sgst;
          byRate.set(line.gstRate, cur);
        }
        return Array.from(byRate.entries()).map(([rt, vals]) => ({
          sply_ty: row.isIntraState ? "INTRA" : "INTER",
          pos: row.isIntraState ? "27" : "29",
          typ: "OE",
          rt,
          txval: Number(vals.txval.toFixed(2)),
          iamt: Number(vals.iamt.toFixed(2)),
          camt: Number(vals.camt.toFixed(2)),
          samt: Number(vals.samt.toFixed(2)),
          csamt: 0
        }));
      }),
      hsn: {
        data: hsnSummary.map((h, idx) => ({
          num: idx + 1,
          hsn_sc: h.hsnCode,
          desc: h.description,
          uqc: resolveOfficialGstUqc(h.uqc),
          qty: h.totalQty,
          val: Number(h.totalValue.toFixed(2)),
          txval: Number(h.taxableValue.toFixed(2)),
          iamt: Number(h.igst.toFixed(2)),
          camt: Number(h.cgst.toFixed(2)),
          samt: Number(h.sgst.toFixed(2)),
          csamt: 0
        }))
      }
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GSTR1_${selectedPeriod}_27AAAAA0000A1Z2.json`;
    a.click();
    URL.revokeObjectURL(url);

    addAuditLog('Export GSTR-1 JSON', 'TaxReturn', selectedPeriod, `Generated GSTR-1 structured JSON draft with ${salesInvoiceCalculations.length} supplies.`);
    setShowSuccessNotification("GSTR-1 JSON draft downloaded. Self-calculation tool - verify with your accountant before filing.");
    setTimeout(() => setShowSuccessNotification(null), 4000);
  };

  // Download CSV Spreadsheet
  const handleDownloadCsv = () => {
    const headers = [
      "Invoice Number",
      "Invoice Date",
      "Customer / Party",
      "GSTIN",
      "Supply Type",
      "Place of Supply",
      "Taxable Value (INR)",
      "CGST (INR)",
      "SGST (INR)",
      "IGST (INR)",
      "Total Invoice Value (INR)"
    ];

    const rows = salesInvoiceCalculations.map(c => [
      `"${c.invoice.id}"`,
      `"${c.invoice.date}"`,
      `"${c.customerName}"`,
      `"${c.gstin}"`,
      `"${c.isB2B ? 'B2B Regular' : 'B2C Retail'}"`,
      `"${c.customerState}"`,
      c.taxableAmount.toFixed(2),
      c.cgst.toFixed(2),
      c.sgst.toFixed(2),
      c.igst.toFixed(2),
      c.totalAmount.toFixed(2)
    ]);

    const csvContent = [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GSTR1_Detailed_Report_${selectedPeriod}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    addAuditLog('Export GST CSV', 'TaxReturn', selectedPeriod, `Downloaded GSTR-1 CSV audit register.`);
  };

  // Simulate Filing
  const handleSimulateFiling = () => {
    if (!guardAction({ user: currentUser, action: 'simulateGstFiling', addAuditLog, language })) {
      return;
    }
    setFilingStatus('filed');
    addAuditLog(
      'Simulate GSTR-1 Filing', 
      'TaxReturn', 
      selectedPeriod, 
      `SIMULATED GSTR-1 filing log recorded for ${selectedPeriod} (no real GSTN submission). Output Tax: ₹${totals.outputTax.toFixed(2)}, Net Payable: ₹${totals.netPayable.toFixed(2)}.`
    );
    setShowSuccessNotification("Simulated GSTR-1 filing logged locally (not submitted to GSTN portal).");
    setTimeout(() => setShowSuccessNotification(null), 5000);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Title */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <div className="p-2 bg-indigo-50 rounded-xl text-indigo-600">
              <Receipt className="w-6 h-6" />
            </div>
            <h2 className="min-w-0 flex-[1_1_12rem] text-xl font-bold tracking-tight text-slate-900">
              {language === 'ta' ? "ஜிஎஸ்டி போர்டல் & எளிதான வரி தாக்கல்" : "GST Portal & Easy Tax Filing"}
            </h2>
            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">
              <CheckCircle2 className="w-3 h-3 mr-1" /> {LOCALES[language].gstr1Structure}
            </Badge>
            <Badge variant="outline" className="h-auto max-w-full whitespace-normal bg-amber-50 text-amber-800 border-amber-300 text-xs">
              {LOCALES[language].notCertifiedNotice}
            </Badge>
          </div>
          <p className="text-xs text-slate-500">
            {language === 'ta' 
              ? "தானியங்கி GSTR-1 அறிக்கை, B2B/B2C விலைப்பட்டியல் அட்டவணை, மற்றும் உள்ளீட்டு வரி வரவு (ITC) சரிபார்ப்பு." 
              : "Automated GSTR-1 filing schedules, B2B & B2C supply ledgers, HSN breakdown, and input tax credit (ITC) reconciliation."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-medium">
            <span className="text-slate-500">Period:</span>
            <select 
              value={selectedPeriod}
              onChange={e => setSelectedPeriod(e.target.value)}
              className="bg-transparent font-bold text-slate-800 outline-none cursor-pointer"
            >
              {periodOptions.map(p => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>
          </div>

          <Button 
            onClick={handleDownloadCsv}
            variant="outline" 
            size="sm" 
            className="text-xs font-semibold gap-1.5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            CSV Register
          </Button>

          <Button 
            onClick={handleDownloadJson}
            variant="outline" 
            size="sm" 
            className="text-xs font-semibold gap-1.5 text-indigo-600 border-indigo-200 hover:bg-indigo-50"
          >
            <FileJson className="w-3.5 h-3.5 text-indigo-600" />
            GSTN JSON
          </Button>

          <Button 
            onClick={handleSimulateFiling}
            size="sm"
            disabled={filingStatus === 'filed' || !simulateFilingGate.allowed}
            title={!simulateFilingGate.allowed ? simulateFilingGate.reason : undefined}
            className="text-xs font-bold gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {filingStatus === 'filed' ? "Simulated Filing Logged" : "Simulate Filing Log"}
          </Button>
        </div>
      </div>

      {/* Success Notification Alert */}
      {showSuccessNotification && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center justify-between animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{showSuccessNotification}</span>
          </div>
          <button 
            onClick={() => setShowSuccessNotification(null)}
            className="text-emerald-700 hover:text-emerald-950 font-bold ml-2 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-slate-200 bg-white">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">
                {language === 'ta' ? "மொத்த வரிக்குட்பட்ட விற்பனை" : "Taxable Turnover"}
              </span>
              <div className="p-1.5 bg-slate-100 rounded-lg text-slate-600">
                <Receipt className="w-4 h-4" />
              </div>
            </div>
            <p className="text-xl font-bold text-slate-900 mt-2">
              ₹{totals.totalTaxable.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              Across {totals.totalInvoicesCount} outward sales invoices
            </p>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">
                {language === 'ta' ? "வெளியீட்டு ஜிஎஸ்டி (Output Tax)" : "Total Output GST"}
              </span>
              <div className="p-1.5 bg-indigo-50 rounded-lg text-indigo-600">
                <ArrowUpRight className="w-4 h-4" />
              </div>
            </div>
            <p className="text-xl font-bold text-indigo-600 mt-2">
              ₹{totals.outputTax.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
            </p>
            <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-500 font-mono">
              <span>CGST: ₹{totals.totalCGST.toFixed(0)}</span>
              <span>•</span>
              <span>SGST: ₹{totals.totalSGST.toFixed(0)}</span>
              {totals.totalIGST > 0 && <span>• IGST: ₹{totals.totalIGST.toFixed(0)}</span>}
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">
                {language === 'ta' ? "உள்ளீட்டு வரி வரவு (ITC)" : "Input Tax Credit (ITC)"}
              </span>
              <div className="p-1.5 bg-emerald-50 rounded-lg text-emerald-600">
                <ArrowDownRight className="w-4 h-4" />
              </div>
            </div>
            <p className="text-xl font-bold text-emerald-600 mt-2">
              ₹{totals.inputTaxCredit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
            </p>
            <p className="text-[11px] text-emerald-700 font-medium mt-1">
              Eligible offset from {itcCalculations.length} purchase orders
            </p>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-white">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-500">
                {language === 'ta' ? "செலுத்த வேண்டிய நிகர ஜிஎஸ்டி" : "Net GST Cash Payable"}
              </span>
              <div className="p-1.5 bg-amber-50 rounded-lg text-amber-600">
                <ShieldCheck className="w-4 h-4" />
              </div>
            </div>
            <p className="text-xl font-bold text-slate-900 mt-2">
              ₹{totals.netPayable.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
            </p>
            <div className="flex items-center gap-1.5 mt-1">
              <Badge className={filingStatus === 'filed' ? "bg-emerald-100 text-emerald-800 text-[10px]" : "bg-amber-100 text-amber-800 text-[10px]"}>
                {filingStatus === 'filed' ? "Simulated Filing" : "Draft Calculation"}
              </Badge>
              <span className="text-[10px] text-slate-400">Due 20th</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs Navigation */}
      <div className="inv-panel-tabs">
        <button
          aria-pressed={activeSubTab === 'summary'}
          onClick={() => setActiveSubTab('summary')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            activeSubTab === 'summary' 
              ? 'bg-slate-900 text-white' 
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {language === 'ta' ? "அடுக்கு சுருக்கம் (Slabs)" : "Tax Slab Breakdown"}
        </button>
        <button
          aria-pressed={activeSubTab === 'b2b'}
          onClick={() => setActiveSubTab('b2b')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            activeSubTab === 'b2b' 
              ? 'bg-slate-900 text-white' 
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          B2B Supplies ({totals.b2bCount})
        </button>
        <button
          aria-pressed={activeSubTab === 'b2c'}
          onClick={() => setActiveSubTab('b2c')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            activeSubTab === 'b2c' 
              ? 'bg-slate-900 text-white' 
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          B2C Small/Large ({totals.b2cCount})
        </button>
        <button
          aria-pressed={activeSubTab === 'hsn'}
          onClick={() => setActiveSubTab('hsn')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            activeSubTab === 'hsn' 
              ? 'bg-slate-900 text-white' 
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          HSN Summary Table 12 ({hsnSummary.length})
        </button>
        <button
          aria-pressed={activeSubTab === 'itc'}
          onClick={() => setActiveSubTab('itc')}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
            activeSubTab === 'itc' 
              ? 'bg-slate-900 text-white' 
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          ITC Ledger (Purchase POs)
        </button>
      </div>

      {/* Content based on selected subtab */}

      {/* 1. Tax Slab Breakdown */}
      {activeSubTab === 'summary' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2 border-slate-200 bg-white">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-bold text-slate-800">
                GST Rate Slab Classification (GSTR-1 Section)
              </CardTitle>
              <CardDescription className="text-xs">
                Taxable turnover and computed liability by rates present on documents (current schedule: {currentValidSlabsText}). {GST_ACCOUNTANT_CONFIRMATION_NOTE}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">GST Slab Rate</TableHead>
                    <TableHead className="text-xs text-right">Items Sold</TableHead>
                    <TableHead className="text-xs text-right">Taxable Turnover</TableHead>
                    <TableHead className="text-xs text-right">CGST</TableHead>
                    <TableHead className="text-xs text-right">SGST</TableHead>
                    <TableHead className="text-xs text-right">IGST</TableHead>
                    <TableHead className="text-xs text-right">Total Tax</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {slabBreakdown.map(slab => (
                    <TableRow key={slab.rate}>
                      <TableCell className="font-bold text-xs">
                        <Badge variant="outline" className="font-mono">
                          {slab.rate}% Slab
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs">{slab.count} lines</TableCell>
                      <TableCell className="text-right text-xs font-medium">
                        ₹{slab.taxable.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="text-right text-xs text-slate-600">
                        ₹{slab.cgst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="text-right text-xs text-slate-600">
                        ₹{slab.sgst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="text-right text-xs text-slate-600">
                        ₹{slab.igst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="text-right text-xs font-bold text-indigo-700">
                        ₹{slab.tax.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="bg-slate-50 font-bold border-t-2 border-slate-300">
                    <TableCell className="text-xs">Total Outward</TableCell>
                    <TableCell className="text-right text-xs">-</TableCell>
                    <TableCell className="text-right text-xs">
                      ₹{totals.totalTaxable.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs text-slate-700">
                      ₹{totals.totalCGST.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs text-slate-700">
                      ₹{totals.totalSGST.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs text-slate-700">
                      ₹{totals.totalIGST.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs text-indigo-800">
                      ₹{totals.outputTax.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Right Checklist Card */}
          <Card className="border-slate-200 bg-white">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-indigo-600" />
                Filing Readiness Audit
              </CardTitle>
              <CardDescription className="text-xs">
                Validation checks prior to GSTR-1 dispatch
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div
                className={`flex items-start gap-2.5 p-2.5 rounded-xl border ${
                  localAuditSummary.gstinOk
                    ? 'bg-emerald-50 border-emerald-100'
                    : 'bg-amber-50 border-amber-200'
                }`}
              >
                {localAuditSummary.gstinOk ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className={`text-xs font-semibold ${localAuditSummary.gstinOk ? 'text-emerald-900' : 'text-amber-900'}`}>
                    {localAuditSummary.gstinOk ? 'B2B GSTIN Format Check Passed' : 'B2B GSTIN Format Attention Needed'}
                  </p>
                  <p className={`text-[11px] ${localAuditSummary.gstinOk ? 'text-emerald-700' : 'text-amber-800'}`}>
                    {localAuditSummary.gstinOk
                      ? `${localAuditSummary.b2bTotal} registered B2B invoice(s) match 15-character GSTIN format.`
                      : `${localAuditSummary.invalidB2bGstinsCount} of ${localAuditSummary.b2bTotal} B2B invoice(s) have invalid GSTIN formatting.`}
                  </p>
                </div>
              </div>

              <div
                className={`flex items-start gap-2.5 p-2.5 rounded-xl border ${
                  localAuditSummary.hsnOk
                    ? 'bg-emerald-50 border-emerald-100'
                    : 'bg-amber-50 border-amber-200'
                }`}
              >
                {localAuditSummary.hsnOk ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className={`text-xs font-semibold ${localAuditSummary.hsnOk ? 'text-emerald-900' : 'text-amber-900'}`}>
                    {localAuditSummary.hsnOk ? 'HSN Codes Present' : 'HSN Codes Incomplete'}
                  </p>
                  <p className={`text-[11px] ${localAuditSummary.hsnOk ? 'text-emerald-700' : 'text-amber-800'}`}>
                    {localAuditSummary.hsnOk
                      ? `${localAuditSummary.hsnTotal} HSN summary line(s) carry at least 4-digit codes.`
                      : `${localAuditSummary.invalidHsnCount} HSN line(s) have missing or short HSN codes.`}
                  </p>
                </div>
              </div>

              <div
                className={`flex items-start gap-2.5 p-2.5 rounded-xl border ${
                  localAuditSummary.placeOfSupplyOk
                    ? 'bg-emerald-50 border-emerald-100'
                    : 'bg-amber-50 border-amber-200'
                }`}
              >
                {localAuditSummary.placeOfSupplyOk ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className={`text-xs font-semibold ${localAuditSummary.placeOfSupplyOk ? 'text-emerald-900' : 'text-amber-900'}`}>
                    Place of Supply Split
                  </p>
                  <p className={`text-[11px] ${localAuditSummary.placeOfSupplyOk ? 'text-emerald-700' : 'text-amber-800'}`}>
                    Intra-state (CGST+SGST) vs Inter-state (IGST) derived from customer state.
                  </p>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <div className="flex justify-between items-center text-xs text-slate-500 mb-1">
                  <span>Local Structure Checks:</span>
                  <span className={`font-bold ${localAuditSummary.checksPassed === localAuditSummary.totalChecks ? 'text-emerald-600' : 'text-amber-700'}`}>
                    {localAuditSummary.checksPassed}/{localAuditSummary.totalChecks} Passed
                  </span>
                </div>
                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${localAuditSummary.checksPassed === localAuditSummary.totalChecks ? 'bg-emerald-500' : 'bg-amber-500'}`}
                    style={{ width: `${localAuditSummary.passPct}%` }}
                  />
                </div>
              </div>

              <Button 
                onClick={handleDownloadJson} 
                className="w-full text-xs font-bold gap-2 bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                <Download className="w-4 h-4" /> Download GSTR-1 JSON Draft
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {/* 2. B2B Invoices */}
      {activeSubTab === 'b2b' && (
        <Card className="border-slate-200 bg-white">
          <CardHeader className="pb-3 flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-bold text-slate-800">
                Table 4A - B2B Invoices (Registered Taxpayers)
              </CardTitle>
              <CardDescription className="text-xs">
                Invoices issued to registered recipients with valid GSTINs.
              </CardDescription>
            </div>
            <div className="w-64">
              <Input
                placeholder="Search invoice or GSTIN..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Invoice #</TableHead>
                    <TableHead className="text-xs">Date</TableHead>
                    <TableHead className="text-xs">Customer Name</TableHead>
                    <TableHead className="text-xs">Recipient GSTIN</TableHead>
                    <TableHead className="text-xs">Place of Supply</TableHead>
                    <TableHead className="text-xs text-right">Taxable Value</TableHead>
                    <TableHead className="text-xs text-right">Tax Amount</TableHead>
                    <TableHead className="text-xs text-right">Total Invoice</TableHead>
                    <TableHead className="text-xs text-center">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {salesInvoiceCalculations
                    .filter(c => c.isB2B)
                    .filter(c => 
                      c.invoice.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      c.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      c.gstin.toLowerCase().includes(searchQuery.toLowerCase())
                    )
                    .map(c => (
                      <TableRow key={c.invoice.id}>
                        <TableCell className="font-mono font-semibold text-xs text-indigo-600">
                          {c.invoice.id}
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">{c.invoice.date}</TableCell>
                        <TableCell className="text-xs font-medium text-slate-800">{c.customerName}</TableCell>
                        <TableCell className="text-xs font-mono text-slate-700">
                          <span className="px-1.5 py-0.5 bg-slate-100 rounded border border-slate-200">
                            {c.gstin}
                          </span>
                        </TableCell>
                        <TableCell className="text-xs">
                          {c.customerState} ({c.isIntraState ? 'Intra-state' : 'Inter-state'})
                        </TableCell>
                        <TableCell className="text-right text-xs font-mono">
                          ₹{c.taxableAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="text-right text-xs font-mono text-indigo-700">
                          ₹{c.totalTax.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="text-right text-xs font-mono font-bold text-slate-900">
                          ₹{c.totalAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="text-center">
                          {validateGstin(c.gstin).valid ? (
                            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]">
                              Format OK
                            </Badge>
                          ) : (
                            <Badge className="bg-amber-50 text-amber-800 border-amber-200 text-[10px]">
                              Check GSTIN
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  {salesInvoiceCalculations.filter(c => c.isB2B).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="text-center py-8 text-xs text-slate-400">
                        No B2B invoices found for the selected period.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 3. B2C Invoices */}
      {activeSubTab === 'b2c' && (
        <Card className="border-slate-200 bg-white">
          <CardHeader className="pb-3 flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-bold text-slate-800">
                Table 5 & 7 - B2C Outward Supplies (Unregistered Consumers)
              </CardTitle>
              <CardDescription className="text-xs">
                Direct sales to unregistered consumers and retail walkthroughs.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Invoice #</TableHead>
                    <TableHead className="text-xs">Date</TableHead>
                    <TableHead className="text-xs">Consumer / Buyer</TableHead>
                    <TableHead className="text-xs">Type</TableHead>
                    <TableHead className="text-xs text-right">Taxable Value</TableHead>
                    <TableHead className="text-xs text-right">CGST</TableHead>
                    <TableHead className="text-xs text-right">SGST</TableHead>
                    <TableHead className="text-xs text-right">Total Invoice</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {salesInvoiceCalculations
                    .filter(c => !c.isB2B)
                    .map(c => (
                      <TableRow key={c.invoice.id}>
                        <TableCell className="font-mono font-semibold text-xs text-indigo-600">
                          {c.invoice.id}
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">{c.invoice.date}</TableCell>
                        <TableCell className="text-xs text-slate-700">{c.customerName}</TableCell>
                        <TableCell className="text-xs text-slate-500">B2C Retail</TableCell>
                        <TableCell className="text-right text-xs font-mono">
                          ₹{c.taxableAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="text-right text-xs font-mono text-slate-600">
                          ₹{c.cgst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="text-right text-xs font-mono text-slate-600">
                          ₹{c.sgst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </TableCell>
                        <TableCell className="text-right text-xs font-mono font-bold text-slate-900">
                          ₹{c.totalAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </TableCell>
                      </TableRow>
                    ))}
                  {salesInvoiceCalculations.filter(c => !c.isB2B).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-8 text-xs text-slate-400">
                        No B2C transactions for this period.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4. HSN Summary (Table 12) */}
      {activeSubTab === 'hsn' && (
        <Card className="border-slate-200 bg-white">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-bold text-slate-800">
              Table 12 - HSN / SAC Summary of Outward Supplies
            </CardTitle>
            <CardDescription className="text-xs">
              Harmonized System of Nomenclature aggregate figures required by GST rules.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">HSN Code</TableHead>
                  <TableHead className="text-xs">Description</TableHead>
                  <TableHead className="text-xs">UQC</TableHead>
                  <TableHead className="text-xs text-right">Total Qty</TableHead>
                  <TableHead className="text-xs text-right">Taxable Value</TableHead>
                  <TableHead className="text-xs text-right">Integrated (IGST)</TableHead>
                  <TableHead className="text-xs text-right">Central (CGST)</TableHead>
                  <TableHead className="text-xs text-right">State (SGST)</TableHead>
                  <TableHead className="text-xs text-right">Total Invoice Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {hsnSummary.map(row => (
                  <TableRow key={`${row.hsnCode}-${row.rate}`}>
                    <TableCell className="font-mono font-bold text-xs text-indigo-700">
                      {row.hsnCode} <span className="text-[10px] text-slate-400">({row.rate}%)</span>
                    </TableCell>
                    <TableCell className="text-xs text-slate-800">{row.description}</TableCell>
                    <TableCell className="text-xs text-slate-600 font-mono">{row.uqc}</TableCell>
                    <TableCell className="text-right text-xs font-mono font-medium">
                      {row.totalQty.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono">
                      ₹{row.taxableValue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono text-slate-600">
                      ₹{row.igst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono text-slate-600">
                      ₹{row.cgst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono text-slate-600">
                      ₹{row.sgst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono font-bold text-slate-900">
                      ₹{row.totalValue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* 5. Input Tax Credit (ITC) */}
      {activeSubTab === 'itc' && (
        <Card className="border-slate-200 bg-white">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-bold text-slate-800">
              Input Tax Credit (ITC) Register - Inward Purchase Orders
            </CardTitle>
            <CardDescription className="text-xs">
              Tax offsets on raw material sourcing and vendor procurement (eligible under Section 16 CGST Act).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Purchase Order #</TableHead>
                  <TableHead className="text-xs">Date</TableHead>
                  <TableHead className="text-xs">Supplier</TableHead>
                  <TableHead className="text-xs text-right">Taxable Procurement</TableHead>
                  <TableHead className="text-xs text-right">Eligible CGST</TableHead>
                  <TableHead className="text-xs text-right">Eligible SGST</TableHead>
                  <TableHead className="text-xs text-right">Total ITC Offset</TableHead>
                  <TableHead className="text-xs text-center">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {itcCalculations.map(c => (
                  <TableRow key={c.po.id}>
                    <TableCell className="font-mono font-semibold text-xs text-slate-900">
                      {c.po.id}
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">{c.po.date}</TableCell>
                    <TableCell className="text-xs font-medium text-slate-800">{c.supplierName}</TableCell>
                    <TableCell className="text-right text-xs font-mono">
                      ₹{c.taxableAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono text-emerald-700">
                      ₹{c.cgst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono text-emerald-700">
                      ₹{c.sgst.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-right text-xs font-mono font-bold text-emerald-700">
                      ₹{c.totalTax.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </TableCell>
                    <TableCell className="text-center">
                      <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] capitalize">
                        {c.po.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
