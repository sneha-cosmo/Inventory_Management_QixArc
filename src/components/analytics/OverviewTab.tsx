import React, { useMemo } from 'react';
import { Award, Briefcase, ChevronRight, ShoppingBag, TrendingUp } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { InventoryItem } from '../../types';
import { Language, LOCALES } from '../../locales';
import {
  formatCurrency,
  ItemCostAndAsp,
  PnlMetrics,
  ProductProfitRow,
  RevenueVsCostPoint
} from './types';
import { useChartFirstMount } from './useChartFirstMount';

interface OverviewTabProps {
  inventory: InventoryItem[];
  itemCostsAndASP: Map<string, ItemCostAndAsp>;
  pnlMetrics: PnlMetrics;
  revenueVsCostChartData: RevenueVsCostPoint[];
  salesOrderCount: number;
  productProfitTable: ProductProfitRow[];
  language: Language;
}

export const OverviewTab = React.memo(function OverviewTab({
  inventory,
  itemCostsAndASP,
  pnlMetrics,
  revenueVsCostChartData,
  salesOrderCount,
  productProfitTable,
  language
}: OverviewTabProps) {
  const t = LOCALES[language];
  const animateProfitChart = useChartFirstMount('analytics-overview-profit-trend');

  const avgOrderValue = salesOrderCount > 0 ? pnlMetrics.grossRevenue / salesOrderCount : null;

  const topFiveProducts = useMemo(() => {
    return [...productProfitTable]
      .filter(p => p.revenue > 0)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
  }, [productProfitTable]);

  const opexDivisor = pnlMetrics.totalOpex > 0 ? pnlMetrics.totalOpex : 1;

  return (
    <div className="space-y-6">
      {/* Period Read-Only Order Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <Card className="shadow-sm border-gray-200 bg-white">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                {t['analytics.overview.ordersCount']}
              </p>
              <p className="text-xl font-black text-slate-800 mt-1">{salesOrderCount}</p>
            </div>
            <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-2xl">
              <ShoppingBag size={16} />
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-sm border-gray-200 bg-white">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                {t['analytics.overview.avgOrderValue']}
              </p>
              <p className="text-xl font-black text-slate-800 mt-1">
                {avgOrderValue !== null ? formatCurrency(avgOrderValue) : '—'}
              </p>
            </div>
            <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-2xl">
              <TrendingUp size={16} />
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Detailed Statement Table Card */}
        <Card className="shadow-sm border-gray-200 lg:col-span-2 bg-white min-w-0">
          <CardHeader className="border-b border-gray-50 pb-3 flex flex-row items-center justify-between">
            <div>
              <CardTitle className="text-sm font-bold text-slate-800">
                Income Statement (P&amp;L Ledger)
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                Corporate summary of income, direct cost of sales, and running costs.
              </CardDescription>
            </div>
            <Badge variant="outline" className="text-[10px] font-bold font-mono">
              INR (₹)
            </Badge>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader className="bg-slate-50">
                <TableRow>
                  <TableHead className="font-bold text-xs text-slate-650 w-2/3">
                    Accounting Line Item
                  </TableHead>
                  <TableHead className="font-bold text-xs text-slate-650 text-right">
                    Value (₹)
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {/* Revenue Segment */}
                <TableRow className="bg-slate-50/20">
                  <TableCell className="font-extrabold text-xs text-slate-800 py-3 uppercase tracking-wider">
                    I. {t['analytics.label.grossRevenue']}
                  </TableCell>
                  <TableCell className="font-extrabold text-xs text-slate-800 text-right py-3">
                    {formatCurrency(pnlMetrics.grossRevenue)}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-slate-50/20">
                  <TableCell className="pl-6 text-xs text-slate-600">
                    Enterprise Product Sales Invoices
                  </TableCell>
                  <TableCell className="text-xs text-slate-600 text-right">
                    {formatCurrency(pnlMetrics.grossRevenue)}
                  </TableCell>
                </TableRow>

                {/* COGS Segment */}
                <TableRow className="bg-slate-50/20">
                  <TableCell className="font-extrabold text-xs text-slate-800 py-3 uppercase tracking-wider">
                    II. {t['analytics.label.cogs']}{' '}
                    <span className="font-normal normal-case text-[10px] text-slate-500">
                      ({t['analytics.label.cogsHint']})
                    </span>
                  </TableCell>
                  <TableCell className="font-extrabold text-xs text-slate-805 text-red-650 text-right py-3">
                    -{formatCurrency(pnlMetrics.cogs)}
                  </TableCell>
                </TableRow>
                {inventory.map(item => {
                  const stats = itemCostsAndASP.get(item.id) || { costPrice: 0, volume: 0 };
                  const lineCogs = stats.volume * stats.costPrice;
                  if (lineCogs === 0) return null;
                  return (
                    <TableRow key={item.id} className="hover:bg-slate-50/20">
                      <TableCell className="pl-6 text-xs text-slate-500 flex items-center gap-1.5">
                        <ChevronRight className="w-3 h-3 text-gray-400" />
                        {item.name}{' '}
                        <span className="text-[10px] font-mono text-gray-400">
                          ({stats.volume} {item.unit} sold @ {formatCurrency(stats.costPrice)} avg
                          cost)
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-slate-500 text-right">
                        -{formatCurrency(lineCogs)}
                      </TableCell>
                    </TableRow>
                  );
                })}

                {/* Profit on Sales */}
                <TableRow className="bg-indigo-50/20 border-t border-indigo-100">
                  <TableCell className="font-extrabold text-xs text-indigo-700 py-3 uppercase tracking-wider">
                    III. {t['analytics.label.profitOnSales']}
                  </TableCell>
                  <TableCell className="font-extrabold text-xs text-indigo-700 text-right py-3">
                    {formatCurrency(pnlMetrics.grossProfit)}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-slate-50/20">
                  <TableCell className="pl-6 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                    {t['analytics.label.grossProfitMargin']}
                  </TableCell>
                  <TableCell className="text-[10px] font-bold text-indigo-500 text-right">
                    {Math.round(pnlMetrics.grossMargin * 100) / 100}%
                  </TableCell>
                </TableRow>

                {/* Running Costs Segment */}
                <TableRow className="bg-slate-50/20">
                  <TableCell className="font-extrabold text-xs text-slate-800 py-3 uppercase tracking-wider">
                    IV. {t['analytics.label.runningCosts']}
                  </TableCell>
                  <TableCell className="font-extrabold text-xs text-red-650 text-right py-3">
                    -{formatCurrency(pnlMetrics.totalOpex)}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-slate-50/20">
                  <TableCell className="pl-6 text-xs text-slate-500 flex items-center gap-1.5">
                    <ChevronRight className="w-3 h-3 text-slate-400" /> Logistics, Freight, and
                    Order Delivery Fullfilment
                  </TableCell>
                  <TableCell className="text-xs text-slate-500 text-right">
                    -{formatCurrency(pnlMetrics.logisticsExpense)}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-slate-50/20">
                  <TableCell className="pl-6 text-xs text-slate-500 flex items-center gap-1.5">
                    <ChevronRight className="w-3 h-3 text-slate-400" /> Storage, Real estate depot
                    rental &amp; physical stock holding costs
                  </TableCell>
                  <TableCell className="text-xs text-slate-500 text-right">
                    -{formatCurrency(pnlMetrics.warehousingExpense)}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-slate-50/20">
                  <TableCell className="pl-6 text-xs text-slate-500 flex items-center gap-1.5">
                    <ChevronRight className="w-3 h-3 text-slate-400" /> Administrative, Accounting
                    tools, Compliance audits &amp; Admin overheads
                  </TableCell>
                  <TableCell className="text-xs text-slate-500 text-right">
                    -{formatCurrency(pnlMetrics.adminExpense)}
                  </TableCell>
                </TableRow>

                {/* Operating Profit */}
                <TableRow className="bg-slate-100 border-t border-slate-205">
                  <TableCell className="font-extrabold text-xs text-slate-800 py-3 uppercase tracking-wider">
                    V. {t['analytics.label.operatingProfit']}
                  </TableCell>
                  <TableCell className="font-extrabold text-xs text-slate-800 text-right py-3">
                    {formatCurrency(pnlMetrics.operatingProfit)}
                  </TableCell>
                </TableRow>

                {/* Taxes and Offsets */}
                <TableRow className="bg-slate-50/20">
                  <TableCell className="font-extrabold text-xs text-slate-850 py-3 uppercase tracking-wider">
                    VI. Statutory Taxes &amp; GST Balance
                  </TableCell>
                  <TableCell className="font-extrabold text-xs text-red-600 text-right py-3">
                    -{formatCurrency(pnlMetrics.netTaxLiability * 0.15)}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-slate-50/20">
                  <TableCell className="pl-6 text-xs text-slate-500">
                    GST Output Tax Collected (Sales Liabilities)
                  </TableCell>
                  <TableCell className="text-xs text-slate-500 text-right">
                    +{formatCurrency(pnlMetrics.gstCollected)}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-slate-50/20">
                  <TableCell className="pl-6 text-xs text-slate-500">
                    GST Input Credit Claimed (Purchases Offset)
                  </TableCell>
                  <TableCell className="text-xs text-slate-500 text-right">
                    -{formatCurrency(pnlMetrics.gstPaid)}
                  </TableCell>
                </TableRow>
                <TableRow className="hover:bg-slate-50/20">
                  <TableCell className="pl-6 text-xs text-slate-500">
                    Net Due GST Settlement Offset
                  </TableCell>
                  <TableCell className="text-xs text-slate-500 text-right">
                    {formatCurrency(pnlMetrics.netTaxLiability)}
                  </TableCell>
                </TableRow>

                {/* Net Profit Line */}
                <TableRow className="bg-indigo-600 border-t border-indigo-700 text-white">
                  <TableCell className="font-black text-xs py-4.5 uppercase tracking-wider pl-4 rounded-l-2xl">
                    VII. {t['analytics.label.netProfit']}
                  </TableCell>
                  <TableCell className="font-black text-sm text-right py-4.5 pr-4 rounded-r-2xl">
                    {formatCurrency(pnlMetrics.netProfit)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Graphical P&L Trends, Running Costs & Top 5 Products Column */}
        <div className="space-y-6 lg:col-span-1 min-w-0">
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-indigo-600" />
                Profit Progression Trend
              </CardTitle>
              <CardDescription className="text-[10px]">
                Visualizing monthly Revenue vs Cost performance logic.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-48 w-full mt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={revenueVsCostChartData}
                    margin={{ left: 4, right: 5, top: 5, bottom: 5 }}
                  >
                    <defs>
                      <linearGradient id="colorRev" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#145af0" stopOpacity={0.15} />
                        <stop offset="95%" stopColor="#145af0" stopOpacity={0.01} />
                      </linearGradient>
                      <linearGradient id="colorNet" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10B981" stopOpacity={0.15} />
                        <stop offset="95%" stopColor="#10B981" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3eafa" />
                    <XAxis
                      dataKey="month"
                      style={{ fontSize: '9px', fontWeight: 'bold' }}
                      stroke="#526683"
                    />
                    <YAxis
                      tickLine={false}
                      style={{ fontSize: '9px' }}
                      width={45}
                      stroke="#526683"
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '8px',
                        border: '1px solid #E2E8F0',
                        padding: '8px',
                        fontSize: '10px'
                      }}
                    />
                    <Legend style={{ fontSize: '9px' }} />
                    <Area
                      type="monotone"
                      dataKey="Revenue"
                      stroke="#145af0"
                      fillOpacity={1}
                      fill="url(#colorRev)"
                      strokeWidth={2}
                      isAnimationActive={animateProfitChart}
                    />
                    <Area
                      type="monotone"
                      dataKey="Net Profit"
                      stroke="#10B981"
                      fillOpacity={1}
                      fill="url(#colorNet)"
                      strokeWidth={2}
                      isAnimationActive={animateProfitChart}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          {/* Compact Running Costs breakdown card */}
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center gap-1.5">
                <Briefcase className="w-4 h-4 text-indigo-600" />
                {t['analytics.label.runningCosts']}
              </CardTitle>
              <CardDescription className="text-[10px]">
                Percentage distribution of indirect cost overheads.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 pt-3">
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-slate-600">Storage &amp; Warehousing Rent</span>
                  <span className="text-slate-800">
                    {formatCurrency(pnlMetrics.warehousingExpense)}
                  </span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-1.5">
                  <div
                    className="bg-amber-500 h-1.5 rounded-full"
                    style={{
                      width: `${(pnlMetrics.warehousingExpense / opexDivisor) * 100}%`
                    }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-slate-600">Logistics &amp; Delivering Packages</span>
                  <span className="text-slate-800">
                    {formatCurrency(pnlMetrics.logisticsExpense)}
                  </span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-1.5">
                  <div
                    className="bg-indigo-500 h-1.5 rounded-full"
                    style={{
                      width: `${(pnlMetrics.logisticsExpense / opexDivisor) * 100}%`
                    }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between text-xs font-bold">
                  <span className="text-slate-600">Administrative Tools &amp; Offsets</span>
                  <span className="text-slate-800">
                    {formatCurrency(pnlMetrics.adminExpense)}
                  </span>
                </div>
                <div className="w-full bg-slate-100 rounded-full h-1.5">
                  <div
                    className="bg-indigo-400 h-1.5 rounded-full"
                    style={{
                      width: `${(pnlMetrics.adminExpense / opexDivisor) * 100}%`
                    }}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Top 5 Products by Revenue */}
          <Card className="shadow-sm border-gray-200 bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center gap-1.5">
                <Award className="w-4 h-4 text-indigo-600" />
                {t['analytics.overview.topProductsTitle']}
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-2">
              {topFiveProducts.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  {t['analytics.overview.topProductsEmpty']}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {topFiveProducts.map((prod, idx) => (
                    <div
                      key={prod.id}
                      className="flex items-center justify-between gap-2 text-xs border-b border-slate-100 pb-2 last:border-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-800 flex items-center gap-1.5 truncate">
                          <span className="text-[10px] font-mono text-indigo-500">#{idx + 1}</span>
                          <span className="truncate">{prod.name}</span>
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {prod.volume} {prod.unit}
                        </span>
                      </div>
                      <span className="font-mono font-bold text-slate-800 shrink-0">
                        {formatCurrency(prod.revenue)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
});
