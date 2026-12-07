import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { InventoryItem, Payment, SalesOrder, Staff, Warehouse } from '../types';
import type { CustomerProfile } from '../rules/customerIntelligence';
import { formatCurrency } from '../rules/valuation';
import type { TaxSettings } from '../rules/tax';
import type { Language } from '../locales';
import CustomerHistoryDialog from '../components/CustomerHistoryDialog';
import { ViewInvoiceDialog } from '../components/shared/ViewInvoiceDialog';

const PAGE_SIZE = 8;
const formatRate = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const blockExternalReminder = () => null;

export interface CustomerDetailsContext {
  salesOrders: SalesOrder[];
  payments: Payment[];
  inventory: InventoryItem[];
  warehouses: Warehouse[];
  taxSettings: TaxSettings;
  now: Date;
  language: Language;
  currentUser: Staff;
}

export function CustomerIntelligenceDetail({ profile, context }: { profile: CustomerProfile; context: CustomerDetailsContext }) {
  const { customer, credit, risk, lifetime } = profile;
  const { currentUser, inventory, warehouses, taxSettings, language, now, payments, salesOrders } = context;
  const [purchasePage, setPurchasePage] = useState(0);
  const [invoicePage, setInvoicePage] = useState(0);
  // The existing document dialogs accept an actor. Supply only view capabilities
  // and omit mutation callbacks so these entry points cannot send data externally.
  const readOnlyUser = useMemo((): Staff => ({ ...currentUser, role: 'viewer', permissions: {} }), [currentUser]);
  const invoices = useMemo(() => profile.invoices.map(row => row.invoice), [profile.invoices]);
  const paymentIds = useMemo(() => new Set(invoices.map(invoice => invoice.id)), [invoices]);
  const customerOrders = useMemo(() => salesOrders.filter(order =>
    order.customerId === customer.id && order.status !== 'cancelled'
  ), [salesOrders, customer.id]);
  const customerPayments = useMemo(() => payments.filter(payment => paymentIds.has(payment.invoiceId)),
    [payments, paymentIds]);
  const purchasePages = Math.ceil(profile.purchases.length / PAGE_SIZE);
  const invoicePages = Math.ceil(profile.invoices.length / PAGE_SIZE);
  const visiblePurchasePage = Math.min(purchasePage, Math.max(0, purchasePages - 1));
  const visibleInvoicePage = Math.min(invoicePage, Math.max(0, invoicePages - 1));

  return (
    <Card aria-labelledby="customer-intelligence-profile" className="border-slate-200 shadow-sm">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <CardTitle className="break-words text-xl" id="customer-intelligence-profile">{customer.name}</CardTitle>
            <div className="flex flex-wrap gap-2">
              <Badge>{profile.segment}</Badge>
              <Badge variant="outline">Payment risk · {risk.level}</Badge>
            </div>
            <CardDescription>
              RFM scores {profile.rfm.recency} / {profile.rfm.frequency} / {profile.rfm.monetary ?? 'Unavailable'}
              {' · '}{profile.recencyDays === null ? 'No recorded completed purchase by period end' : profile.recencyDays + ' days since last completed purchase at period end'}
            </CardDescription>
          </div>
          <CustomerHistoryDialog
            customer={customer}
            invoices={invoices}
            payments={customerPayments}
            salesOrders={customerOrders}
            inventory={inventory}
            language={language}
            now={now}
            currentUser={readOnlyUser}
            businessName={warehouses[0]?.legalName ?? warehouses[0]?.name}
            onOpenPaymentReminder={blockExternalReminder}
            trigger={<Button type="button" variant="outline">Open customer history <ExternalLink className="size-4" /></Button>}
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Recorded sales in period" value={formatCurrency(profile.sales)} note={profile.valuedPurchases + ' priced purchases'} />
          <Metric label="Completed purchases" value={String(profile.purchaseCount)} note={formatRate.format(profile.purchasesPerMonth) + ' per 30 days'} />
          <Metric label="Average recorded order value" value={profile.averageOrderValue === null ? 'Unavailable' : formatCurrency(profile.averageOrderValue)} />
          <Metric label="Known current balance" value={formatCurrency(profile.outstanding)} note={profile.overdueCount + ' overdue · ' + formatCurrency(profile.overdueAmount) + '. ' + profile.unverifiedBalances + ' balances unverified.'} />
        </div>

        <div className="grid gap-3 lg:grid-cols-3">
          <Metric label="Late-payment risk" value={risk.score === null ? 'Insufficient history' : risk.level + ' · ' + risk.score + '/100'}
            note={risk.evidence + ' reliable due-dated outcomes, ' + risk.lateCount + ' late. Mean delay ' + formatRate.format(risk.meanDelay) + ' days across late outcomes. Overdue exposure ' + formatRate.format(risk.overdueShare * 100) + '% of eligible billed value.'} />
          <Metric label="Estimated credit limit" value={credit ? formatCurrency(credit.limit) : 'Insufficient evidence'} note={credit
            ? formatCurrency(credit.monthlySales) + ' monthly recorded sales × ' + formatRate.format(credit.onTimeRate * 100) +
              '% on-time full settlement (' + credit.settledCount + ' settled invoices), less current outstanding. Advisory only.'
            : 'Requires 3 credible due-dated outcomes, 2 dated settlements, 3 valued purchases spanning 45 days, and reliable current balances.'} />
          <Metric label="Estimated lifetime value · 12-month horizon" value={lifetime ? formatCurrency(lifetime.projected) : 'Insufficient evidence'}
            note={formatCurrency(profile.datedCollections) + ' in dated receipts from completed purchases in the selected period. ' +
              (lifetime ? formatCurrency(lifetime.monthlyCollections) + ' per observed 30 days × 12.' : 'Projection requires 90 observed days, 3 receipt days and 2 valued purchases.')} />
        </div>

        <section aria-labelledby="customer-intelligence-purchases" className="space-y-2">
          <h3 id="customer-intelligence-purchases" className="font-semibold">Completed purchases in period</h3>
          {profile.purchases.length ? (
            <ul className="divide-y rounded-lg border bg-white">
              {profile.purchases.slice(visiblePurchasePage * PAGE_SIZE, (visiblePurchasePage + 1) * PAGE_SIZE).map(row => (
                <li key={row.order.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <span className="min-w-0 break-all font-medium">{row.order.id} · {row.day}</span>
                  <span>{row.amount === null ? 'Amount unavailable' : formatCurrency(row.amount)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-600">No recorded completed purchases in the selected period.</p>}
          <Pager page={visiblePurchasePage} pages={purchasePages} label="purchases" onChange={setPurchasePage} />
        </section>

        <section aria-labelledby="customer-intelligence-invoices" className="space-y-2">
          <h3 id="customer-intelligence-invoices" className="font-semibold">Invoice and payment evidence as of today</h3>
          {profile.invoices.length ? (
            <ul className="divide-y rounded-lg border bg-white">
              {profile.invoices.slice(visibleInvoicePage * PAGE_SIZE, (visibleInvoicePage + 1) * PAGE_SIZE).map(row => (
                <li key={row.invoice.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0 space-y-1">
                    <p className="break-all font-medium">{row.invoice.id} · Due {row.dueDay ?? 'Unverified'}</p>
                    <p className="text-slate-600">
                      {row.balance === null ? 'Unverified balance' : formatCurrency(row.balance) + ' outstanding'}
                      {row.partial ? ' · Partially paid' : ''}
                      {row.overdueDays !== null ? ' · ' + row.overdueDays + ' days overdue' : ''}
                      {row.settledDay ? ' · Fully paid ' + row.settledDay : ''}
                      {row.paidFromSnapshot ? ' · Payment dates unavailable' : ''}
                      {!row.timingReliable && !row.paidFromSnapshot ? ' · Timing evidence incomplete' : ''}
                    </p>
                  </div>
                  <ViewInvoiceDialog
                    trigger={<Button type="button" size="sm" variant="outline">Open invoice {row.invoice.id}</Button>}
                    invoice={row.invoice}
                    order={row.order}
                    customer={customer}
                    inventory={inventory}
                    payments={customerPayments}
                    invoices={invoices}
                    salesOrders={customerOrders}
                    warehouses={warehouses}
                    taxSettings={taxSettings}
                    language={language}
                    now={now}
                    currentUser={readOnlyUser}
                    onOpenPaymentReminder={blockExternalReminder}
                  />
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-600">No reliably linked issued sales invoices.</p>}
          <Pager page={visibleInvoicePage} pages={invoicePages} label="invoices" onChange={setInvoicePage} />
        </section>
      </CardContent>
    </Card>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-sm font-medium text-slate-700">{label}</p>
      <p className="break-words text-lg font-semibold text-slate-950">{value}</p>
      {note && <p className="text-xs leading-relaxed text-slate-600">{note}</p>}
    </div>
  );
}

export function Pager({ page, pages, label, onChange }: {
  page: number; pages: number; label: string; onChange: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={label + ' pages'} className="flex flex-wrap items-center gap-2 text-sm">
      <Button type="button" variant="outline" size="sm" aria-label={'Previous ' + label + ' page'}
        disabled={page <= 0} onClick={() => onChange(page - 1)}>Previous</Button>
      <span>Page {page + 1} of {pages}</span>
      <Button type="button" variant="outline" size="sm" aria-label={'Next ' + label + ' page'}
        disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>Next</Button>
    </nav>
  );
}
