import React, { useState } from 'react';
import { History, ArrowUpRight, AlertTriangle, Plus, Printer } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { StatCard } from '../components/shared/StatCard';
import { SubTab } from '../components/shared/SubTab';
import { ViewInvoiceDialog } from '../components/shared/ViewInvoiceDialog';
import { WhatsAppReminderButton } from '../components/shared/WhatsAppReminderButton';
import CustomerHistoryDialog from '../components/CustomerHistoryDialog';
import EasyTaxFilingPanel from '../components/EasyTaxFilingPanel';
import TallySyncPanel from '../components/TallySyncPanel';
import SplitMergePanel from '../components/SplitMergePanel';
import {
  Customer,
  EwayBill,
  EwayBillSettings,
  InventoryItem,
  Invoice,
  Payment,
  PurchaseOrder,
  SalesOrder,
  Staff,
  Supplier,
  Warehouse
} from '../types';
import type {
  EwayBillCancelPayload,
  EwayBillGeneratePayload,
  EwayBillVehicleUpdatePayload
} from '../components/EwayBillPanel';
import { LOCALES, Language } from '../locales';
import { Clock as AppClock } from '../rules/clock';
import { invoiceView } from '../rules/derived';
import type { InvoiceDisplayView } from '../services/workspaceCreditBalances';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../rules/ewayBill';
import { TaxSettings, validateGstin } from '../rules/tax';
import { useActionGate } from '../hooks/useInventoryStore';
import { defaultBillingView, type BillingView } from '../navigation/navigation';

function AddPaymentDialog({
  open,
  onOpenChange,
  invoices,
  viewInvoice,
  onAdd
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoices: Invoice[];
  viewInvoice: InvoiceDisplayView;
  onAdd: (p: Payment) => boolean | void;
}) {
  const [formData, setFormData] = useState({ invoiceId: '', amount: '', method: 'bank_transfer' as Payment['method'], reference: '' });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = onAdd({
      id: `PAY-${AppClock.getCurrentDate().getTime()}`,
      invoiceId: formData.invoiceId,
      date: AppClock.getCurrentDateString(),
      amount: Number(formData.amount),
      method: formData.method,
      reference: formData.reference
    });
    if (saved === false) return;
    onOpenChange(false);
    setFormData({ invoiceId: '', amount: '', method: 'bank_transfer', reference: '' });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={handleSubmit}>
          <DialogHeader><DialogTitle>Receive Payment</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Select Invoice</Label>
              <select
                className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={formData.invoiceId}
                onChange={e => {
                  const inv = invoices.find(i => i.id === e.target.value);
                  const view = inv ? viewInvoice(inv) : null;
                  setFormData({ ...formData, invoiceId: e.target.value, amount: view ? view.balance.toString() : '' });
                }}
                required
              >
                <option value="">-- Choose Invoice --</option>
                {invoices
                  .map(i => ({ inv: i, view: viewInvoice(i) }))
                  .filter(({ view }) => !view.paymentBlocked && view.status !== 'paid' && view.status !== 'void' && view.status !== 'draft' && view.balance > 0)
                  .map(({ inv, view }) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.id} (Bal: ₹{view.balance.toLocaleString()} — {view.status.toUpperCase()})
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2"><Label>Amount Received (₹)</Label><Input type="number" min="0.01" step="0.01" value={formData.amount} onChange={e => setFormData({ ...formData, amount: e.target.value })} required /></div>
              <div className="space-y-2">
                <Label>Method</Label>
                <select className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm" value={formData.method} onChange={e => setFormData({ ...formData, method: e.target.value as Payment['method'] })}>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="cash">Cash</option>
                  <option value="check">Check</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>
            <div className="space-y-2"><Label>Reference # / Notes</Label><Input value={formData.reference} onChange={e => setFormData({ ...formData, reference: e.target.value })} placeholder="e.g. UTR Number" /></div>
          </div>
          <DialogFooter><Button type="submit" className="w-full bg-indigo-600 text-white">Record & Sync Balance</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const STATE_TO_CODE: Record<string, string> = {
  Maharashtra: '27',
  Karnataka: '29',
  Delhi: '07',
  'Tamil Nadu': '33',
  Gujarat: '24',
  'Uttar Pradesh': '09',
  'West Bengal': '19',
  Telangana: '36',
  Rajasthan: '08'
};

function AddCustomerDialog({
  open,
  onOpenChange,
  onAdd
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (c: Customer) => void;
}) {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    contact: '',
    address: '',
    city: '',
    gstin: '',
    state: 'Maharashtra'
  });
  const [gstinError, setGstinError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedGstin = formData.gstin.trim().toUpperCase();
    if (trimmedGstin) {
      const check = validateGstin(trimmedGstin);
      if (!check.valid) {
        setGstinError(check.reason || 'Invalid 15-character GSTIN.');
        return;
      }
    }
    setGstinError(null);
    onAdd({
      id: `cust-${AppClock.getCurrentDate().getTime()}`,
      ...formData,
      city: formData.city.trim() || undefined,
      gstin: trimmedGstin || undefined,
      stateCode: STATE_TO_CODE[formData.state] || '27'
    });
    onOpenChange(false);
    setFormData({ name: '', email: '', contact: '', address: '', city: '', gstin: '', state: 'Maharashtra' });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={handleSubmit}>
          <DialogHeader><DialogTitle>Register New Customer</DialogTitle></DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2"><Label>Business Name</Label><Input value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })} required /></div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2"><Label>Email</Label><Input type="email" value={formData.email} onChange={e => setFormData({ ...formData, email: e.target.value })} required /></div>
              <div className="space-y-2"><Label>Primary Contact</Label><Input value={formData.contact} onChange={e => setFormData({ ...formData, contact: e.target.value })} required /></div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2"><Label>Billing Address</Label><Input value={formData.address} onChange={e => setFormData({ ...formData, address: e.target.value })} /></div>
              <div className="space-y-2"><Label>City (for E-Invoice Loc)</Label><Input placeholder="e.g. Mumbai" value={formData.city} onChange={e => setFormData({ ...formData, city: e.target.value })} required /></div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>GSTIN Number</Label>
                <Input
                  placeholder="e.g. 27AAAAA1111A1ZW"
                  value={formData.gstin}
                  onChange={e => {
                    setFormData({ ...formData, gstin: e.target.value.toUpperCase() });
                    if (gstinError) setGstinError(null);
                  }}
                  maxLength={15}
                  className="uppercase"
                />
                {gstinError && <p className="text-[11px] text-red-600 font-medium">{gstinError}</p>}
              </div>
              <div className="space-y-2">
                <Label>Billing State</Label>
                <select
                  className="w-full flex h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={formData.state}
                  onChange={e => setFormData({ ...formData, state: e.target.value })}
                  required
                >
                  <option value="Maharashtra">Maharashtra (27 - MH)</option>
                  <option value="Karnataka">Karnataka (29 - KA)</option>
                  <option value="Delhi">Delhi (07 - DL)</option>
                  <option value="Tamil Nadu">Tamil Nadu (33 - TN)</option>
                  <option value="Gujarat">Gujarat (24 - GJ)</option>
                  <option value="Uttar Pradesh">Uttar Pradesh (09 - UP)</option>
                  <option value="West Bengal">West Bengal (19 - WB)</option>
                  <option value="Telangana">Telangana (36 - TS)</option>
                  <option value="Rajasthan">Rajasthan (08 - RJ)</option>
                </select>
              </div>
            </div>
          </div>
          <DialogFooter><Button type="submit" className="w-full bg-indigo-600 text-white">Add Customer Profile</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function BillingPage({
  view,
  invoiceReference = '',
  onClearInvoiceReference,
  invoices,
  setInvoices,
  payments,
  customers,
  salesOrders,
  setSalesOrders,
  inventory,
  purchaseOrders,
  suppliers,
  warehouses,
  ewayBills = [],
  ewbSettings = DEFAULT_EWAY_BILL_SETTINGS,
  taxSettings,
  onGenerateEwb,
  onUpdateEwbVehicle,
  onCancelEwb,
  onGenerateIRN,
  onAddPayment,
  getInvoiceView,
  onOpenPaymentReminder,
  onAddCustomer,
  addAuditLog,
  checkPermission,
  currentUser,
  language = 'en',
  now,
  deliveryFollowUpDays = 7
}: {
  view?: BillingView;
  invoiceReference?: string;
  onClearInvoiceReference?: () => void;
  invoices: Invoice[];
  setInvoices: React.Dispatch<React.SetStateAction<Invoice[]>>;
  payments: Payment[];
  customers: Customer[];
  salesOrders: SalesOrder[];
  setSalesOrders: React.Dispatch<React.SetStateAction<SalesOrder[]>>;
  inventory: InventoryItem[];
  purchaseOrders: PurchaseOrder[];
  suppliers: Supplier[];
  warehouses?: Warehouse[];
  ewayBills?: EwayBill[];
  ewbSettings?: EwayBillSettings;
  taxSettings?: TaxSettings;
  onGenerateEwb?: (invoice: Invoice, order: SalesOrder, payload: EwayBillGeneratePayload) => Promise<void>;
  onUpdateEwbVehicle?: (ewbNo: string, payload: EwayBillVehicleUpdatePayload) => Promise<void>;
  onCancelEwb?: (ewbNo: string, payload: EwayBillCancelPayload) => Promise<void>;
  onGenerateIRN: (invoiceId: string) => void;
  onAddPayment: (p: Payment) => boolean | void;
  getInvoiceView?: InvoiceDisplayView;
  onOpenPaymentReminder?: (customerId: string, invoiceIds: string[]) => { url: string } | null;
  onAddCustomer: (c: Customer) => void;
  addAuditLog: (action: string, entityType: string, entityId: string, details: string) => void;
  checkPermission: (perm: string) => boolean;
  currentUser?: Staff;
  language?: Language;
  now?: Date;
  deliveryFollowUpDays?: number;
}) {
  const effectiveNow = now ?? AppClock.getCurrentDate();
  const viewInvoice: InvoiceDisplayView = getInvoiceView ?? (invoice => ({ ...invoiceView(invoice, payments, effectiveNow),
    creditedAmount: 0, refundedAmount: 0, paymentBlocked: false }));
  const businessName = warehouses?.[0]?.legalName || warehouses?.[0]?.name || 'InvPredict';
  const [internalTab, setBillingTab] = useState<BillingView>(defaultBillingView);
  const billingTab = view ?? internalTab;
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<string>('all');
  const [openPayment, setOpenPayment] = useState(false);
  const [openCustomer, setOpenCustomer] = useState(false);
  const [previousTab, setPreviousTab] = useState(billingTab);
  if (previousTab !== billingTab) {
    setPreviousTab(billingTab);
    setOpenPayment(false);
    setOpenCustomer(false);
  }
  const customerGate = useActionGate(currentUser, 'createCustomer', language);
  const paymentGate = useActionGate(currentUser, 'recordPayment', language);
  const canManageCustomers = customerGate.allowed;
  const custTooltip = customerGate.reason;
  const canRecordPayment = paymentGate.allowed;
  const payTooltip = paymentGate.reason;

  const derivedInvoices = invoices.map(inv => ({
    inv,
    view: viewInvoice(inv)
  }));

  const overdueEntries = derivedInvoices.filter(({ view }) => view.status === 'overdue');
  const stats = {
    totalOutstanding: derivedInvoices
      .filter(({ view }) => view.status !== 'void' && view.status !== 'draft')
      .reduce((sum, { view }) => sum + view.balance, 0),
    totalReceived: payments.reduce((sum, p) => sum + p.amount, 0),
    overdueCount: overdueEntries.length,
    overdueAmount: overdueEntries.reduce((sum, { view }) => sum + view.balance, 0)
  };

  const filteredInvoices = derivedInvoices.filter(({ inv, view: invoice }) => invoiceReference
    ? inv.id === invoiceReference
    : invoiceStatusFilter === 'all' || invoice.status === invoiceStatusFilter);
  const showInvoiceStats = !view || billingTab === 'invoices';
  const t = LOCALES[language];

  return (
    <div className="space-y-6">
      {(showInvoiceStats || billingTab === 'payments') && (
        <div className={showInvoiceStats ? 'inv-billing-kpis' : 'inv-billing-kpis !grid-cols-1'}>
          {showInvoiceStats && <StatCard
            appearance="dashboard"
            title="Total Outstanding"
            value={`₹${stats.totalOutstanding.toLocaleString()}`}
            subtitle="Amount yet to be collected"
            trend="down"
            icon={<History className="text-red-600" />}
          />}
          <StatCard
            appearance="dashboard"
            title="Total Cash Received"
            value={`₹${stats.totalReceived.toLocaleString()}`}
            subtitle="Direct collection amount"
            trend="up"
            icon={<ArrowUpRight className="text-green-600" />}
          />
          {showInvoiceStats && <StatCard
            appearance="dashboard"
            title="Overdue Accounts"
            value={`${stats.overdueCount} (₹${stats.overdueAmount.toLocaleString()})`}
            subtitle={stats.overdueCount > 0 ? 'Past due balance requiring follow-up' : 'No overdue invoices'}
            trend={stats.overdueCount > 0 ? 'down' : 'up'}
            icon={<AlertTriangle className={stats.overdueCount > 0 ? 'text-red-600' : 'text-gray-400'} />}
          />}
        </div>
      )}

      <div className="inv-billing-toolbar">
        {!view && <div className="inv-segments">
          <SubTab active={billingTab === 'invoices'} onClick={() => setBillingTab('invoices')} label="Invoices" />
          <SubTab active={billingTab === 'payments'} onClick={() => setBillingTab('payments')} label="Payment History" />
          <SubTab active={billingTab === 'customers'} onClick={() => setBillingTab('customers')} label="Customers" />
          <SubTab active={billingTab === 'gst'} onClick={() => setBillingTab('gst')} label="GST Portal & Reports" />
          <SubTab active={billingTab === 'tally_sync'} onClick={() => setBillingTab('tally_sync')} label="Tally ERP Sync" />
          <SubTab active={billingTab === 'split_merge'} onClick={() => setBillingTab('split_merge')} label="Split / Merge" />
        </div>}
        <div className="flex gap-2">
          {billingTab === 'customers' ? (
            canManageCustomers ? (
              <Button onClick={() => setOpenCustomer(true)} className="bg-indigo-600 text-white rounded-xl"><Plus className="mr-2 h-4 w-4" /> Add Customer</Button>
            ) : (
              <div className="relative group inline-block" title={custTooltip}>
                <Button disabled className="bg-indigo-600 opacity-60 cursor-not-allowed text-white rounded-xl"><Plus className="mr-2 h-4 w-4" /> Add Customer</Button>
                <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                  {custTooltip}
                </div>
              </div>
            )
          ) : billingTab === 'gst' ? (
            <div className="text-xs bg-emerald-50 text-emerald-700 font-bold px-3 py-1.5 rounded-xl border border-emerald-200 flex items-center">
              {LOCALES[language].gstr1Structure}
            </div>
          ) : billingTab === 'tally_sync' ? (
            <div className="text-xs bg-amber-50 text-amber-800 font-mono font-bold px-3 py-1.5 rounded-xl border border-amber-200 flex items-center">
              {LOCALES[language].tallyXmlExportSimulated}
            </div>
          ) : billingTab === 'split_merge' ? (
            <div className="text-xs bg-indigo-50 text-indigo-700 font-bold px-3 py-1.5 rounded-xl border border-indigo-200 flex items-center">
              POS BILL CONSOLE
            </div>
          ) : canRecordPayment ? (
            <Button onClick={() => setOpenPayment(true)} className="bg-indigo-600 text-white rounded-xl"><Plus className="mr-2 h-4 w-4" /> Record Payment</Button>
          ) : (
            <div className="relative group inline-block" title={payTooltip}>
              <Button disabled className="bg-indigo-600 opacity-60 cursor-not-allowed text-white rounded-xl"><Plus className="mr-2 h-4 w-4" /> Record Payment</Button>
              <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                {payTooltip}
              </div>
            </div>
          )}
        </div>
      </div>

      <AnimatePresence mode={view ? 'sync' : 'wait'}>
        <motion.div
          key={billingTab}
          initial={view ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={view ? undefined : { opacity: 0, y: -10 }}
          transition={{ duration: 0.2 }}
        >
          {billingTab === 'invoices' && (
            <Card className="shadow-sm border-gray-200">
              <CardHeader className="flex flex-row items-center justify-between gap-4">
                <CardTitle>Sales Invoices</CardTitle>
                <select
                  aria-label="Filter invoices by status"
                  className="text-xs border border-slate-200 rounded-xl bg-white font-bold px-3 py-1.5 text-slate-700 cursor-pointer h-8"
                  value={invoiceReference ? 'all' : invoiceStatusFilter}
                  disabled={Boolean(invoiceReference)}
                  onChange={e => setInvoiceStatusFilter(e.target.value)}
                >
                  <option value="all">All Statuses ({derivedInvoices.length})</option>
                  <option value="overdue">Overdue ({stats.overdueCount})</option>
                  <option value="unpaid">Unpaid</option>
                  <option value="partial">Partial</option>
                  <option value="paid">Paid</option>
                  <option value="draft">Draft</option>
                  <option value="void">Void</option>
                </select>
              </CardHeader>
              <CardContent>
                {invoiceReference && (
                  <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                    <span role="status" className="wrap-anywhere">{t['billing.invoiceReference']} · {invoiceReference}</span>
                    {onClearInvoiceReference && (
                      <Button type="button" variant="outline" size="sm" onClick={onClearInvoiceReference}>
                        {t['billing.clearInvoiceReference']}
                      </Button>
                    )}
                  </div>
                )}
                {invoiceReference && filteredInvoices.length === 0 && (
                  <p className="mb-3 text-sm text-slate-600">{t['billing.invoiceReferenceMissing']}</p>
                )}
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice #</TableHead>
                      <TableHead>Order #</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Due Date</TableHead>
                      <TableHead>Total</TableHead>
                      <TableHead>Paid</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredInvoices.map(({ inv, view }) => {
                      const order = salesOrders.find(so => so.id === inv.orderId);
                      const customer = customers.find(c => c.id === order?.customerId);
                      const purchase = inv.orderType === 'purchase' ? purchaseOrders.find(po => po.id === inv.orderId) : undefined;
                      const supplier = purchase && suppliers.find(row => row.id === purchase.supplierId);
                      return (
                        <TableRow key={inv.id}>
                          <TableCell className="font-bold">{inv.id}</TableCell>
                          <TableCell className="text-xs">{inv.orderId}</TableCell>
                          <TableCell>{supplier?.name ?? customer?.name ?? 'Multiple'}</TableCell>
                          <TableCell className="text-sm">{inv.dueDate}</TableCell>
                          <TableCell>₹{inv.totalAmount.toLocaleString()}
                            {view.creditedAmount > 0 && <span className="block text-xs text-slate-600">Credit ₹{view.creditedAmount.toLocaleString()}</span>}
                            {view.refundedAmount > 0 && <span className="block text-xs text-slate-600">Refund ₹{view.refundedAmount.toLocaleString()}</span>}
                            {view.paymentBlocked && <span className="block text-xs text-red-800">Balance needs reconciliation</span>}
                          </TableCell>
                          <TableCell className="text-green-600">₹{view.paidAmount.toLocaleString()}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Badge className={`uppercase text-[10px] font-bold border ${
                                view.status === 'paid' ? 'bg-green-50 text-green-700 border-green-200' :
                                view.status === 'overdue' ? 'bg-red-50 text-red-700 border-red-200' :
                                view.status === 'partial' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                view.status === 'unpaid' ? 'bg-orange-50 text-orange-700 border-orange-200' :
                                'bg-slate-100 text-slate-600 border-slate-200'
                              }`}>
                                {view.status === 'overdue' ? `OVERDUE (${view.daysOverdue}d)` : view.status.toUpperCase()}
                              </Badge>
                              {view.partiallyPaid && (
                                <Badge className="bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                  Partial: ₹{view.paidAmount.toLocaleString()} paid
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-2 flex-wrap">
                              {inv.orderType === 'sales' && view.status === 'overdue' && view.balance > 0 && customer && (
                                <WhatsAppReminderButton
                                  customerId={customer.id}
                                  invoiceIds={[inv.id]}
                                  customer={customer}
                                  invoices={invoices}
                                  salesOrders={salesOrders}
                                  payments={payments}
                                  now={effectiveNow}
                                  currentUser={currentUser}
                                  language={language}
                                  businessName={businessName}
                                  onOpenPaymentReminder={onOpenPaymentReminder}
                                />
                              )}
                              <ViewInvoiceDialog
                                trigger={<Button variant="ghost" size="sm" className="text-indigo-600"><Printer className="w-4 h-4 mr-1" /> Print</Button>}
                                invoice={inv}
                                order={order}
                                customer={customer}
                                inventory={inventory}
                                invoices={invoices}
                                salesOrders={salesOrders}
                                payments={payments}
                                now={effectiveNow}
                                deliveryFollowUpDays={deliveryFollowUpDays}
                                onGenerateIRN={onGenerateIRN}
                                onOpenPaymentReminder={onOpenPaymentReminder}
                                warehouses={warehouses}
                                ewayBills={ewayBills}
                                currentUser={currentUser}
                                language={language}
                                ewbSettings={ewbSettings}
                                taxSettings={taxSettings}
                                onGenerateEwb={onGenerateEwb}
                                onUpdateEwbVehicle={onUpdateEwbVehicle}
                                onCancelEwb={onCancelEwb}
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {billingTab === 'payments' && (
            <Card className="shadow-sm border-gray-200">
              <CardHeader><CardTitle>Cash Book / Payment Register</CardTitle></CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Receipt #</TableHead>
                      <TableHead>Invoice #</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead>Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payments.map(p => {
                      const invoice = invoices.find(inv => inv.id === p.invoiceId);
                      const order = salesOrders.find(so => so.id === invoice?.orderId);
                      const customer = customers.find(c => c.id === order?.customerId);
                      return (
                        <TableRow key={p.id}>
                          <TableCell>{p.date}</TableCell>
                          <TableCell className="font-mono text-xs">{p.id}</TableCell>
                          <TableCell className="font-bold">{p.invoiceId}</TableCell>
                          <TableCell>{customer?.name || 'Walk-in'}</TableCell>
                          <TableCell className="capitalize">{p.method.replace('_', ' ')}</TableCell>
                          <TableCell className="font-bold text-green-600">₹{p.amount.toLocaleString()}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {billingTab === 'customers' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {customers.map(c => {
                const customerSalesInvoices = invoices.filter(inv => {
                  if (inv.orderType !== 'sales') return false;
                  const so = salesOrders.find(o => o.id === inv.orderId);
                  return so?.customerId === c.id;
                });
                const overdueSalesInvoiceIds = customerSalesInvoices
                  .filter(inv => {
                    const v = viewInvoice(inv);
                    return v.status === 'overdue' && v.balance > 0;
                  })
                  .map(inv => inv.id);

                return (
                <Card key={c.id} className="shadow-sm border-gray-200">
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-lg font-bold">{c.name}</CardTitle>
                    <div className="p-2 bg-indigo-50 rounded-lg"><History className="w-4 h-4 text-indigo-600" /></div>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs text-gray-400 uppercase font-bold tracking-wider">Contact Details</p>
                        <p className="text-sm font-medium">{c.email}</p>
                        <p className="text-sm text-gray-500">{c.contact}</p>
                      </div>
                      <Separator />
                      <div className="flex justify-between items-center">
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase font-bold">Total Invoiced</p>
                          <p className="font-bold">₹{customerSalesInvoices.reduce((sum, inv) => sum + inv.totalAmount, 0).toLocaleString()}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] text-gray-400 uppercase font-bold">Balance</p>
                          <p className="font-bold text-red-600">₹{customerSalesInvoices.reduce((sum, inv) => sum + viewInvoice(inv).balance, 0).toLocaleString()}</p>
                        </div>
                      </div>
                      <div className="space-y-2">
                        {overdueSalesInvoiceIds.length > 0 && (
                          <WhatsAppReminderButton
                            customerId={c.id}
                            invoiceIds={overdueSalesInvoiceIds}
                            customer={c}
                            invoices={invoices}
                            salesOrders={salesOrders}
                            payments={payments}
                            now={effectiveNow}
                            currentUser={currentUser}
                            language={language}
                            businessName={businessName}
                            onOpenPaymentReminder={onOpenPaymentReminder}
                            className="w-full"
                          />
                        )}
                        <CustomerHistoryDialog
                          customer={c}
                          invoices={invoices}
                          payments={payments}
                          salesOrders={salesOrders}
                          inventory={inventory}
                          now={effectiveNow}
                          language={language}
                          currentUser={currentUser}
                          businessName={businessName}
                          onOpenPaymentReminder={onOpenPaymentReminder}
                          trigger={
                            <Button variant="outline" className="w-full text-xs h-8">View Purchase History & Ledger</Button>
                          }
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>
                );
              })}
            </div>
          )}

          {billingTab === 'gst' && (
            <EasyTaxFilingPanel
              inventory={inventory}
              customers={customers}
              salesOrders={salesOrders}
              invoices={invoices}
              purchaseOrders={purchaseOrders}
              suppliers={suppliers}
              currentUser={currentUser}
              language={language}
              addAuditLog={addAuditLog}
            />
          )}

          {billingTab === 'tally_sync' && (
            <TallySyncPanel
              invoices={invoices}
              payments={payments}
              purchaseOrders={purchaseOrders}
              customers={customers}
              suppliers={suppliers}
              salesOrders={salesOrders}
              inventory={inventory}
              currentUser={currentUser}
              language={language}
              onAddAuditLog={addAuditLog}
              checkPermission={checkPermission}
            />
          )}

          {billingTab === 'split_merge' && (
            <SplitMergePanel
              inventory={inventory}
              customers={customers}
              salesOrders={salesOrders}
              invoices={invoices}
              setSalesOrders={setSalesOrders}
              setInvoices={setInvoices}
              currentUser={currentUser}
              addAuditLog={addAuditLog}
              language={language}
            />
          )}
        </motion.div>
      </AnimatePresence>

      <AddPaymentDialog open={openPayment} onOpenChange={setOpenPayment} invoices={invoices} viewInvoice={viewInvoice} onAdd={onAddPayment} />
      <AddCustomerDialog open={openCustomer} onOpenChange={setOpenCustomer} onAdd={onAddCustomer} />
    </div>
  );
}
