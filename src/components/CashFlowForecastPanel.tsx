import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { Customer, Invoice, Payment, PurchaseOrder, SalesOrder, Supplier } from '../types';
import { Clock } from '../rules/clock';
import {
  buildCashFlowForecast, cashFlowScenarios, type ForecastGrouping, type ForecastHorizon, type ForecastScenario
} from '../rules/cashFlowForecast';
import { formatCurrency } from '../rules/valuation';
import { Language, LOCALES } from '../locales';

interface CashFlowForecastPanelProps {
  invoices: readonly Invoice[];
  payments: readonly Payment[];
  salesOrders: readonly SalesOrder[];
  customers: readonly Customer[];
  purchaseOrders: readonly PurchaseOrder[];
  suppliers: readonly Supplier[];
  now: Date;
  lastSavedAt: string | null;
  language?: Language;
}

interface InvoiceEvidenceRow {
  invoiceId: string;
  orderId: string;
  party: string;
  timing: 'scheduled' | 'overdue' | 'undated';
  dueDate: string | null;
  outstanding: number;
  source: 'payments' | 'invoice';
  forecastDate: string | null;
  amountInWindow: number;
}

const scenarioLabels: Record<ForecastScenario, string> = {
  baseline: 'Baseline',
  conservative: 'Conservative',
  optimistic: 'Optimistic'
};

const scenarios: ForecastScenario[] = ['baseline', 'conservative', 'optimistic'];

function describeScenario(scenario: ForecastScenario): string {
  const example = cashFlowScenarios[scenario];
  const whenDated = example.scheduledDelayDays ? example.scheduledDelayDays + ' days after due date' : 'on due date';
  const whenOverdue = example.overduePercent
    ? example.overduePercent + '% of overdue balances in ' + example.overdueDelayDays + ' days.'
    : 'Overdue collections excluded.';
  return example.scheduledPercent + '% of dated receivables ' + whenDated + '. ' + whenOverdue;
}

const timingLabels: Record<InvoiceEvidenceRow['timing'], string> = {
  scheduled: 'Scheduled',
  overdue: 'Overdue',
  undated: 'Unscheduled'
};

const selectClass = 'min-h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-xs';
const pageSize = 25;

function amountLabel(amount: number | null): string {
  return amount === null ? 'Unavailable' : formatCurrency(amount);
}

function shortDate(date: string): string {
  return Clock.formatDate(date).slice(5);
}

function InvoiceEvidence({ title, rows, payable }: { title: string; rows: InvoiceEvidenceRow[]; payable?: boolean }) {
  const [page, setPage] = useState(0);
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);

  return (
    <details className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">
        {title} ({rows.length})
      </summary>
      {rows.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted-foreground">No eligible open invoices in loaded records.</p>
      ) : (
        <>
          <Table aria-label={title}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Invoice / order</TableHead>
                <TableHead scope="col">{payable ? 'Supplier' : 'Customer'}</TableHead>
                <TableHead scope="col">Recorded due date</TableHead>
                <TableHead scope="col">Balance source</TableHead>
                <TableHead scope="col" className="text-right">Outstanding</TableHead>
                <TableHead scope="col">{payable ? 'Scheduled outflow' : 'Scenario collection date'}</TableHead>
                <TableHead scope="col" className="text-right">Within horizon</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(row => (
                <TableRow key={row.invoiceId}>
                  <TableCell>
                    <span className="block font-semibold">{row.invoiceId}</span>
                    <span className="text-xs text-muted-foreground">{row.orderId}</span>
                  </TableCell>
                  <TableCell>{row.party}</TableCell>
                  <TableCell>
                    <span className="block">{row.dueDate ?? 'Unavailable'}</span>
                    <span className="text-xs text-muted-foreground">{timingLabels[row.timing]}</span>
                  </TableCell>
                  <TableCell>{row.source === 'payments' ? 'Linked payments' : 'Invoice paid amount'}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(row.outstanding)}</TableCell>
                  <TableCell>{row.forecastDate ?? 'None scheduled'}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(row.amountInWindow)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {lastPage > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              <span>Showing {currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, rows.length)} of {rows.length}</span>
              <div className="inv-panel-tabs">
                <button type="button" className="px-3 disabled:opacity-50" disabled={currentPage === 0}
                  onClick={() => setPage(currentPage - 1)}>Previous</button>
                <button type="button" className="px-3 disabled:opacity-50" disabled={currentPage === lastPage}
                  onClick={() => setPage(currentPage + 1)}>Next</button>
              </div>
            </div>
          )}
        </>
      )}
    </details>
  );
}

export default function CashFlowForecastPanel({
  invoices, payments, salesOrders, customers, purchaseOrders, suppliers, now, lastSavedAt, language = 'en'
}: CashFlowForecastPanelProps) {
  const t = LOCALES[language];
  const [horizon, setHorizon] = useState<ForecastHorizon>(30);
  const [grouping, setGrouping] = useState<ForecastGrouping>('weekly');
  const [scenario, setScenario] = useState<ForecastScenario>('baseline');
  const forecast = useMemo(() => buildCashFlowForecast({ invoices, payments, now, horizon, grouping, scenario }),
    [invoices, payments, now, horizon, grouping, scenario]);
  const { coverage } = forecast;

  const chartData = forecast.buckets.map(bucket => ({
    ...bucket,
    dateRange: shortDate(bucket.start) + ' to ' + shortDate(bucket.end),
    projected: bucket.estimatedScheduled + bucket.estimatedOverdue
  }));
  const hasTimedAmounts = chartData.some(bucket => bucket.projected > 0 || bucket.scheduled > 0 || (bucket.scheduledOutflows ?? 0) > 0);
  const saved = lastSavedAt ? Clock.formatDisplayDateTime(lastSavedAt) : '';
  const calculated = Clock.formatDisplayDateTime(now) || 'Unavailable';

  const evidence = useMemo(() => {
    const customersById = new Map(customers.map(customer => [customer.id, customer]));
    const salesOrdersById = new Map(salesOrders.map(order => [order.id, order]));
    const suppliersById = new Map(suppliers.map(supplier => [supplier.id, supplier]));
    const purchaseOrdersById = new Map(purchaseOrders.map(order => [order.id, order]));
    const receivables: InvoiceEvidenceRow[] = forecast.lines.map(line => {
      const order = salesOrdersById.get(line.orderId);
      return {
        ...line,
        party: (order && (customersById.get(order.customerId)?.name || order.customerName)) || 'Unknown customer',
        source: line.balanceSource,
        forecastDate: line.scenarioDate,
        amountInWindow: line.estimateWithinHorizon
      };
    });
    const payables: InvoiceEvidenceRow[] = forecast.payables.map(line => {
      const order = purchaseOrdersById.get(line.orderId);
      return {
        ...line,
        party: (order && suppliersById.get(order.supplierId)?.name) || 'Unknown supplier',
        source: line.balanceSource,
        forecastDate: line.scheduledDate,
        amountInWindow: line.scheduledWithinHorizon
      };
    });
    return { receivables, payables };
  }, [customers, salesOrders, suppliers, purchaseOrders, forecast.lines, forecast.payables]);

  const metrics = [
    { label: 'Scheduled collections', value: forecast.scheduledReceipts, description: 'Outstanding sales invoices with due dates in this window.' },
    { label: 'Estimated receipts', value: forecast.projectedReceipts, description: 'Hypothetical collections under the selected scenario.' },
    { label: 'Recorded invoice outflows', value: forecast.outflows, description: 'Dated supplier invoices and overdue balances due now.' },
    { label: 'Partial net movement', value: forecast.netMovement, description: forecast.outflows === null
      ? 'Receipts only. Supplier outflow data is unavailable.'
      : 'Estimated receipts less covered supplier outflows.' }
  ];

  const excludedEvidence = coverage.invalidInvoices + coverage.conflictingInvoiceIds +
    coverage.invoicesWithUncertainPayments + coverage.paidStatusConflicts;
  const showPaymentEvidence = coverage.invalidPayments + coverage.duplicatePayments + coverage.conflictingPaymentIds > 0;
  const showInvoiceEvidence = excludedEvidence + coverage.duplicateInvoices > 0;

  return (
    <section aria-labelledby="cash-flow-heading" className="min-w-0 space-y-4">
      <Card>
        <CardHeader>
          <h2 id="cash-flow-heading" className="text-lg font-bold text-slate-900">Cash-flow forecast</h2>
          <CardDescription>Plan around recorded invoice balances and test collection assumptions.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-sm font-medium">
              <span>Horizon</span>
              <select className={selectClass} value={horizon} onChange={event => setHorizon(Number(event.target.value) as ForecastHorizon)}>
                <option value={30}>30 days</option><option value={60}>60 days</option><option value={90}>90 days</option>
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              <span>View</span>
              <select className={selectClass} value={grouping} onChange={event => setGrouping(event.target.value as ForecastGrouping)}>
                <option value="weekly">Weekly</option><option value="monthly">Monthly</option>
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              <span>Scenario</span>
              <select className={selectClass} value={scenario} onChange={event => setScenario(event.target.value as ForecastScenario)}>
                {Object.entries(scenarioLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>
          <div aria-label="Scenario comparison" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {scenarios.map(key => (
              <div key={key} aria-current={key === scenario ? 'true' : undefined}
                className={key === scenario ? 'rounded-xl border border-indigo-200 bg-indigo-50 p-3' : 'rounded-xl border border-slate-200 p-3'}>
                <h3 className="text-sm font-semibold text-slate-900">{scenarioLabels[key]}</h3>
                <p className="break-words font-bold tabular-nums text-indigo-900">{amountLabel(forecast.scenarioReceipts[key])}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{describeScenario(key)}</p>
              </div>
            ))}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Calculation time {calculated}. Last workspace snapshot {saved || 'unavailable'}. These timestamps describe the workspace records.
          </p>
        </CardContent>
      </Card>

      {forecast.outflows === null ? (
        <div className="space-y-3" aria-live="polite">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">{t['analytics.cashFlow.moneyComingIn']}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="break-words text-lg font-bold tabular-nums text-slate-900">
                  {amountLabel(forecast.projectedReceipts)}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Estimated receipts under the selected scenario (scheduled due-date collections: {amountLabel(forecast.scheduledReceipts)}).
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm">{t['analytics.cashFlow.moneyGoingOut']}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="break-words text-lg font-bold tabular-nums text-slate-900">
                  {amountLabel(forecast.outflows)}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {t['analytics.cashFlow.moneyGoingOutEmpty']}
                </p>
              </CardContent>
            </Card>
          </div>
          <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600">
            {t['analytics.cashFlow.supplierUnavailableNote']}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4" aria-live="polite">
          {metrics.map(metric => (
            <Card key={metric.label}>
              <CardHeader>
                <CardTitle className="text-sm">{metric.label}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="break-words text-lg font-bold tabular-nums text-slate-900">{amountLabel(metric.value)}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{metric.description}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Forecast by period</CardTitle>
          <CardDescription>
            {forecast.asOf && forecast.horizonEnd ? forecast.asOf + ' through ' + forecast.horizonEnd : 'Forecast dates unavailable'}
            {'. Amounts in INR.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="min-w-0 space-y-4">
          {hasTimedAmounts ? (
            <figure aria-label="Chart of collections and covered outflows by period">
              <div className="h-64 min-w-0 sm:h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 4, left: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3eafa" />
                    <XAxis dataKey="dateRange" axisLine={false} tickLine={false} minTickGap={20} tick={{ fontSize: 11 }} />
                    <YAxis tickLine={false} width={56} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(value: number) => formatCurrency(value)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {forecast.scheduledReceipts !== null && (
                      <Bar dataKey="scheduled" name="Due-date collections" fill="#60a5fa" />
                    )}
                    {forecast.projectedReceipts !== null && (
                      <Bar dataKey="projected" name="Scenario receipts" fill="#145af0" />
                    )}
                    {forecast.outflows !== null && (
                      <Bar dataKey="scheduledOutflows" name="Supplier outflows" fill="#7658f6" />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </figure>
          ) : (
            <p className="rounded-xl border border-slate-200 p-4 text-sm text-muted-foreground">
              {forecast.scheduledReceipts === null && forecast.outflows === null
                ? 'Timed amounts are unavailable from the loaded records.'
                : 'No scheduled or estimated amounts fall in this window.'}
            </p>
          )}
          {chartData.length > 0 && (
            <Table aria-label="Cash-flow periods">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Period</TableHead>
                  <TableHead scope="col" className="text-right">Due-date collections</TableHead>
                  <TableHead scope="col" className="text-right">Estimated dated receipts</TableHead>
                  <TableHead scope="col" className="text-right">Estimated overdue receipts</TableHead>
                  <TableHead scope="col" className="text-right">Supplier outflows</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {chartData.map(bucket => (
                  <TableRow key={bucket.start}>
                    <TableCell className="font-medium">{bucket.start} to {bucket.end}</TableCell>
                    <TableCell className="text-right tabular-nums">{amountLabel(forecast.scheduledReceipts === null ? null : bucket.scheduled)}</TableCell>
                    <TableCell className="text-right tabular-nums">{amountLabel(forecast.projectedReceipts === null ? null : bucket.estimatedScheduled)}</TableCell>
                    <TableCell className="text-right tabular-nums">{amountLabel(forecast.projectedReceipts === null ? null : bucket.estimatedOverdue)}</TableCell>
                    <TableCell className="text-right tabular-nums">{amountLabel(bucket.scheduledOutflows)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <details className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">
          {t['analytics.cashFlow.coverageTitle']}
        </summary>
        <div className="space-y-2 border-t border-slate-100 px-4 py-3 text-sm leading-relaxed text-slate-700">
          <p>Opening and closing cash are unavailable. Operating expenses, bank balances, and obligations without a recorded supplier invoice are outside the available data. Overdue supplier balances are shown as due now.</p>
          <p>
            {coverage.invoiceRecords} invoice records loaded. {coverage.openReceivables} open customer balances and {coverage.openPayables} open supplier balances included in the review.
            {' '}{coverage.fallbackBalances} open balances use the invoice paid amount when linked payment records supply no balance evidence.
            {!coverage.paymentsAvailable && ' Linked payment records are unavailable.'}
          </p>
          <p>
            Overdue customer balances {formatCurrency(forecast.overdueOutstanding)}. Undated customer balances {formatCurrency(forecast.undatedOutstanding)}.
            {' '}Overdue supplier balances {formatCurrency(forecast.overduePayableOutstanding)}. Undated supplier balances {formatCurrency(forecast.undatedPayableOutstanding)}.
            {' '}Undated balances stay outside the forecast periods.
          </p>
          {showInvoiceEvidence && (
            <p>
              Invoice checks found {coverage.invalidInvoices} invalid records, {coverage.conflictingInvoiceIds} conflicting invoice IDs,
              {' '}{coverage.paidStatusConflicts} paid-status conflicts, and {coverage.invoicesWithUncertainPayments} invoices with uncertain linked payments.
              {' '}Identical duplicates skipped {coverage.duplicateInvoices}.
            </p>
          )}
          {showPaymentEvidence && (
            <p>
              Payment checks found {coverage.invalidPayments} invalid records and {coverage.conflictingPaymentIds} conflicting payment IDs.
              {' '}Identical duplicates skipped {coverage.duplicatePayments}.
            </p>
          )}
          {coverage.balanceDisagreements > 0 && (
            <p>{coverage.balanceDisagreements} recorded invoice paid amounts differed from linked payments as of the calculation date. Linked payments take precedence where the balance is usable.</p>
          )}
        </div>
      </details>

      <InvoiceEvidence title="Customer invoice sources" rows={evidence.receivables} />
      <InvoiceEvidence title="Supplier invoice sources" rows={evidence.payables} payable />
    </section>
  );
}
