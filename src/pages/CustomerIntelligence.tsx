import { useMemo, useState } from 'react';
import { CalendarDays, CircleDollarSign, ShoppingBag, Target, UserCheck, UserPlus, Users, Wallet } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { Customer, Invoice } from '../types';
import { Clock } from '../rules/clock';
import { canViewCustomerIntelligence } from '../rules/customerIntelligenceAccess';
import { buildCustomerIntelligence, type CustomerProfile, type CustomerSegment } from '../rules/customerIntelligence';
import { formatCurrency } from '../rules/valuation';
import { CustomerIntelligenceDetail, Pager, type CustomerDetailsContext } from '../components/CustomerIntelligenceDetail';

interface CustomerIntelligenceProps extends CustomerDetailsContext {
  customers: Customer[];
  invoices: Invoice[];
}

const SEGMENTS: CustomerSegment[] = ['Champions', 'Loyal', 'New', 'Potential loyal', 'At risk', 'Inactive'];
const RANGE_PRESETS = [30, 90, 365];
const PAGE_SIZE = 12;
const averageFrequency = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const selectClass = 'h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm';

const riskClass = {
  Low: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  Medium: 'border-amber-200 bg-amber-50 text-amber-900',
  High: 'border-red-200 bg-red-50 text-red-900',
  'Insufficient history': 'border-slate-200 bg-slate-50 text-slate-700'
};

function PaymentRisk({ profile }: { profile: CustomerProfile }) {
  return <Badge variant="outline" className={riskClass[profile.risk.level]}>{profile.risk.level}</Badge>;
}

export default function CustomerIntelligence(props: CustomerIntelligenceProps) {
  if (!canViewCustomerIntelligence(props.currentUser)) return null;
  return <IntelligenceWorkspace {...props} />;
}

function IntelligenceWorkspace(props: CustomerIntelligenceProps) {
  const { customers, salesOrders, invoices, payments, now } = props;
  const today = Clock.formatDate(now);
  const [period, setPeriod] = useState(() => ({ start: Clock.offsetDaysString(-89, today), end: today }));
  const [segment, setSegment] = useState<CustomerSegment | 'all'>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const result = useMemo(() => buildCustomerIntelligence({ customers, salesOrders, invoices, payments, now, period }),
    [customers, salesOrders, invoices, payments, now, period]);
  const counts = useMemo(() => {
    const tally = new Map<CustomerSegment, number>();
    for (const row of result.profiles) tally.set(row.segment, (tally.get(row.segment) ?? 0) + 1);
    return SEGMENTS.map(name => ({ name, count: tally.get(name) ?? 0 }));
  }, [result.profiles]);
  const displayed = useMemo(() => {
    const term = query.trim().toLowerCase();
    return result.profiles.filter(row => (segment === 'all' || row.segment === segment) &&
      (!term || row.customer.name.toLowerCase().includes(term) || row.customer.id.toLowerCase().includes(term)))
      .sort((a, b) => b.sales - a.sales || a.customer.name.localeCompare(b.customer.name));
  }, [result.profiles, query, segment]);
  const pages = Math.ceil(displayed.length / PAGE_SIZE);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  const rows = displayed.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const selected = result.profiles.find(row => row.customer.id === customerId);
  const stats = [
    { label: 'Total customers', value: result.totalCustomers, icon: Users },
    { label: 'Active customers', value: result.activeCustomers, icon: UserCheck },
    { label: 'New by first recorded purchase', value: result.newCustomers, icon: UserPlus },
    { label: 'Repeat customers', value: result.repeatCustomers, icon: ShoppingBag },
    { label: 'Customers overdue today', value: result.customersWithOverdue, icon: Wallet },
    { label: 'Recorded sales', value: formatCurrency(result.recordedSales), icon: CircleDollarSign },
    { label: 'Average recorded order value', value: result.averageOrderValue === null ? 'Unavailable' : formatCurrency(result.averageOrderValue), icon: Target },
    { label: 'Purchases per active customer', value: result.purchasesPerActiveCustomer === null ? 'Unavailable' : averageFrequency.format(result.purchasesPerActiveCustomer), icon: CalendarDays }
  ];
  const resultMissing = result.missingPurchaseAmounts + result.excludedPurchases + result.unlinkedInvoices;

  function choosePeriod(next: { start: string; end: string }) {
    setPeriod(next);
    setPage(0);
  }

  return (
    <section aria-label="Customer Intelligence overview" className="min-w-0 space-y-5">
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grow space-y-1 text-sm font-medium sm:grow-0">
              <span>From date</span>
              <Input className="min-w-0" type="date" value={period.start} max={period.end || today}
                onChange={event => choosePeriod({ ...period, start: event.target.value })} />
            </label>
            <label className="grow space-y-1 text-sm font-medium sm:grow-0">
              <span>To date</span>
              <Input className="min-w-0" type="date" value={period.end} min={period.start} max={today}
                onChange={event => choosePeriod({ ...period, end: event.target.value })} />
            </label>
            <div className="flex flex-wrap gap-2" aria-label="Date range presets">
              {RANGE_PRESETS.map(days => {
                const start = Clock.offsetDaysString(1 - days, today);
                const active = period.end === today && period.start === start;
                return <Button key={days} type="button" variant={active ? 'default' : 'outline'} size="sm"
                  aria-pressed={active} onClick={() => choosePeriod({ start, end: today })}>{days} days</Button>;
              })}
            </div>
          </div>
          <p className="text-sm text-slate-600">
            The date range filters completed purchases and RFM. Balances, overdue invoices and payment risk are current as of {result.today}.
          </p>
          {!result.periodValid && <p role="alert" className="text-sm text-red-700">Select a valid date range ending on or before today.</p>}
        </CardContent>
      </Card>

      {result.periodValid && (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {stats.map(({ label, value, icon: Icon }) => (
              <Card key={label} className="min-w-0 border-slate-200 shadow-sm">
                <CardContent className="flex min-w-0 flex-col gap-2 p-3 sm:flex-row sm:items-center sm:p-4">
                  <span className="shrink-0 self-start rounded-xl bg-blue-50 p-2 text-blue-700"><Icon className="size-4" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-600">{label}</p>
                    <p className="break-words text-xl font-bold tabular-nums text-slate-950">{value}</p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {resultMissing > 0 && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Data coverage · {result.excludedPurchases} completed orders excluded for invalid dates or links.
              {' '}{result.missingPurchaseAmounts} included purchases have no verifiable amount.
              {' '}{result.unlinkedInvoices} issued invoices have missing or ambiguous order links.
            </p>
          )}

          <Card className="border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">Recency, frequency and monetary segments</CardTitle>
              <CardDescription>Completed purchase history through period end and recorded sales within the selected period.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {result.totalCustomers > 0 && (
                <div className="h-36 w-full min-w-0" aria-hidden="true">
                  <ResponsiveContainer width="100%" height="100%" minWidth={1}>
                    <BarChart data={counts} margin={{ left: 0, right: 8 }}>
                      <XAxis dataKey="name" tick={false} axisLine={false} />
                      <YAxis width={30} allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} />
                      <Bar dataKey="count" fill="#2563eb" radius={[5, 5, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <ul className="grid grid-cols-2 gap-2 text-xs md:grid-cols-6">
                {counts.map(({ name, count }) => (
                  <li key={name} className="rounded-lg bg-blue-50 px-2 py-1 text-blue-950">{name} · <strong>{count}</strong></li>
                ))}
              </ul>
              <details className="text-sm text-slate-700">
                <summary className="cursor-pointer font-medium">How the scores and estimates work</summary>
                <div className="mt-2 space-y-2">
                  <p>Recency scores 3 within 30 days, 2 through 90, then 1. Frequency scores 3 from four purchases and 2 from two. Monetary scores 3 from ₹50,000 and 2 from ₹10,000. No reliable monetary value is marked unavailable.</p>
                  <p>Inactive means over 180 days or no completed purchase by period end. At risk means 91–180 days. New means a single purchase and its first recorded completed date in range. Champions score 3 on all measures; remaining recent customers with two or more period purchases are Loyal, and the rest are Potential loyal.</p>
                  <p>Payment risk combines up to 50 points for late outcomes, 30 for mean late days capped at 30 and 20 for overdue share. Scoring requires three credible due-dated outcomes. High requires at least 60 points and late outcomes from two distinct orders.</p>
                  <p>Credit and lifetime-value estimates are advisory. Lifetime value is a 12-month run-rate from dated collections. Recorded sales use order totals; returns or discounts are reflected only where captured in the source amounts.</p>
                </div>
              </details>
            </CardContent>
          </Card>

          <Card className="min-w-0 border-slate-200 shadow-sm">
            <CardHeader><CardTitle className="text-base">Customer profiles</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-sm font-medium">
                  <span>Search customers</span><Input value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
                </label>
                <label className="space-y-1 text-sm font-medium">
                  <span>Segment</span>
                  <select className={selectClass} value={segment} onChange={event => { setSegment(event.target.value as typeof segment); setPage(0); }}>
                    <option value="all">All segments</option>
                    {SEGMENTS.map(option => <option key={option} value={option}>{option}</option>)}
                  </select>
                </label>
              </div>
              {rows.length ? (
                <>
                  <div className="hidden min-w-0 overflow-x-auto md:block">
                    <Table>
                      <TableHeader><TableRow>
                        <TableHead>Customer</TableHead><TableHead>Segment</TableHead><TableHead>Purchases</TableHead>
                        <TableHead>Recorded sales</TableHead><TableHead>Payment risk</TableHead>
                      </TableRow></TableHeader>
                      <TableBody>{rows.map(profile => (
                        <TableRow key={profile.customer.id} data-state={profile.customer.id === customerId ? 'selected' : undefined}>
                          <TableCell><Button type="button" variant="link" className="h-auto whitespace-normal break-words p-0 text-left"
                            onClick={() => setCustomerId(profile.customer.id)}>{profile.customer.name}</Button></TableCell>
                          <TableCell>{profile.segment}</TableCell><TableCell>{profile.purchaseCount}</TableCell>
                          <TableCell>{formatCurrency(profile.sales)}</TableCell><TableCell><PaymentRisk profile={profile} /></TableCell>
                        </TableRow>
                      ))}</TableBody>
                    </Table>
                  </div>
                  <ul className="space-y-2 md:hidden">
                    {rows.map(profile => (
                      <li key={profile.customer.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3">
                        <div className="min-w-0">
                          <Button type="button" variant="link" className="h-auto whitespace-normal break-words p-0 text-left"
                            onClick={() => setCustomerId(profile.customer.id)}>{profile.customer.name}</Button>
                          <p className="text-sm text-slate-600">{profile.segment} · {profile.purchaseCount} purchases · {formatCurrency(profile.sales)}</p>
                        </div>
                        <PaymentRisk profile={profile} />
                      </li>
                    ))}
                  </ul>
                  <Pager page={currentPage} pages={pages} label="customers" onChange={setPage} />
                </>
              ) : <p className="text-sm text-slate-600">{result.totalCustomers ? 'No customers match the filters.' : 'No customer records available.'}</p>}
            </CardContent>
          </Card>

          {selected && <CustomerIntelligenceDetail key={selected.customer.id} profile={selected} context={props} />}
        </>
      )}
    </section>
  );
}
