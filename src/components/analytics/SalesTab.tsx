import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowUpRight, Download, Layers, Percent, Users } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Category, InventoryItem, SalesOrder } from '../../types';
import { Language, LOCALES } from '../../locales';
import { Clock } from '../../rules/clock';
import { SegmentedOption, SegmentedSwitch } from './SegmentedSwitch';
import {
  CategorySalesRow,
  CustomerProfitRow,
  formatCurrency,
  getMarginBadgeClass,
  PnlMetrics,
  ProductProfitRow,
  ProductSortField,
  SalesSectionId
} from './types';
import { useChartFirstMount } from './useChartFirstMount';
import { prefetchAnalyticsTab } from './lazyPanels';

interface SalesTabProps {
  productProfitTable: ProductProfitRow[];
  customerProfitLedger: CustomerProfitRow[];
  pnlMetrics: PnlMetrics;
  sortField: ProductSortField;
  sortAsc: boolean;
  onSortFieldChange: (field: ProductSortField) => void;
  onToggleSortAsc: () => void;
  inventory: InventoryItem[];
  filteredSalesOrders: SalesOrder[];
  categories: Category[];
  language: Language;
}

const CHART_PALETTE = ['#4F46E5', '#14B8A6', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899'];

export const SalesTab = React.memo(function SalesTab({
  productProfitTable,
  customerProfitLedger,
  pnlMetrics,
  sortField,
  sortAsc,
  onSortFieldChange,
  onToggleSortAsc,
  inventory,
  filteredSalesOrders,
  categories,
  language
}: SalesTabProps) {
  const t = LOCALES[language];
  const prefersReducedMotion = useReducedMotion();
  const [section, setSection] = useState<SalesSectionId>('product');
  const [showZeroSales, setShowZeroSales] = useState(false);

  const animateProductChart = useChartFirstMount('analytics-sales-product');
  const animateCategoryChart = useChartFirstMount('analytics-sales-category');
  const animateCustomerChart = useChartFirstMount('analytics-sales-customer');

  const fadeTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.18, ease: 'easeOut' as const };

  const options: SegmentedOption<SalesSectionId>[] = [
    {
      value: 'product',
      label: t['analytics.sales.byProduct'],
      icon: <Layers className="w-3.5 h-3.5" />
    },
    {
      value: 'category',
      label: t['analytics.sales.byCategory'],
      icon: <Layers className="w-3.5 h-3.5" />
    },
    {
      value: 'customer',
      label: t['analytics.sales.byCustomer'],
      icon: <Users className="w-3.5 h-3.5" />
    }
  ];

  // Category aggregates derived directly from filteredSalesOrders + inventory + categories
  const categoryRows = useMemo<CategorySalesRow[]>(() => {
    const itemIdToCategoryId = new Map<string, string>();
    inventory.forEach(item => {
      itemIdToCategoryId.set(item.id, item.categoryId || 'uncategorized');
    });

    const aggregates: Record<string, { revenue: number; unitsSold: number }> = {};
    categories.forEach(cat => {
      aggregates[cat.id] = { revenue: 0, unitsSold: 0 };
    });
    aggregates['uncategorized'] = { revenue: 0, unitsSold: 0 };

    filteredSalesOrders.forEach(order => {
      order.items.forEach(it => {
        const catId = itemIdToCategoryId.get(it.itemId) || 'uncategorized';
        if (!aggregates[catId]) {
          aggregates[catId] = { revenue: 0, unitsSold: 0 };
        }
        aggregates[catId].revenue += it.quantity * it.rate;
        aggregates[catId].unitsSold += it.quantity;
      });
    });

    const raw = Object.entries(aggregates)
      .map(([catId, data]) => {
        const name =
          catId === 'uncategorized'
            ? 'Uncategorized'
            : categories.find(c => c.id === catId)?.name || 'Direct Miscellaneous';
        return {
          id: catId,
          name,
          unitsSold: data.unitsSold,
          revenue: data.revenue
        };
      })
      .filter(r => r.revenue > 0 || r.id !== 'uncategorized');

    const totalRev = raw.reduce((sum, r) => sum + r.revenue, 0);

    return raw
      .map(r => ({
        ...r,
        sharePct: totalRev > 0 ? (r.revenue / totalRev) * 100 : 0
      }))
      .sort((a, b) => b.revenue - a.revenue);
  }, [filteredSalesOrders, inventory, categories]);

  const visibleProducts = useMemo(() => {
    if (showZeroSales) return productProfitTable;
    return productProfitTable.filter(p => p.volume > 0 || p.revenue > 0);
  }, [productProfitTable, showZeroSales]);

  const visibleCategories = useMemo(() => {
    if (showZeroSales) return categoryRows;
    return categoryRows.filter(c => c.unitsSold > 0 || c.revenue > 0);
  }, [categoryRows, showZeroSales]);

  const visibleCustomers = useMemo(() => {
    if (showZeroSales) return customerProfitLedger;
    return customerProfitLedger.filter(c => c.orderCount > 0 || c.sales > 0);
  }, [customerProfitLedger, showZeroSales]);

  const productChartData = useMemo(() => {
    return visibleProducts.map(p => ({
      name: p.name.split(' ')[0],
      'Margin %': Math.round(p.margin * 10) / 10,
      'Revenue (₹)': p.revenue,
      fullName: p.name
    }));
  }, [visibleProducts]);

  const categoryChartData = useMemo(() => {
    return visibleCategories.map(c => ({
      name: c.name,
      Revenue: Math.round(c.revenue),
      sharePct: Math.round(c.sharePct * 10) / 10
    }));
  }, [visibleCategories]);

  const customerChartData = useMemo(() => {
    const totalSalesAll = pnlMetrics.grossRevenue;
    return visibleCustomers.map(c => ({
      name: c.name.split(' ')[0],
      fullName: c.name,
      Sales: Math.round(c.sales),
      sharePct: totalSalesAll > 0 ? Math.round((c.sales / totalSalesAll) * 1000) / 10 : 0
    }));
  }, [visibleCustomers, pnlMetrics.grossRevenue]);

  const handleExportCsv = () => {
    const dateStamp = Clock.getCurrentDateString();
    let csv = '';
    let filename = '';

    if (section === 'product') {
      csv =
        'Product,SKU,Qty Sold,Avg Cost (INR),Avg Selling Price (INR),Revenue (INR),Profit (INR),Margin (%)\n' +
        visibleProducts
          .map(p => {
            const hasSales = p.volume > 0;
            return `"${p.name}","${p.sku}",${p.volume},${hasSales ? p.unitCost.toFixed(2) : ''},${
              hasSales ? p.unitPrice.toFixed(2) : ''
            },${p.revenue.toFixed(2)},${p.profit.toFixed(2)},${(
              Math.round(p.margin * 10) / 10
            ).toFixed(1)}`;
          })
          .join('\n');
      filename = `Sales_By_Product_${dateStamp}.csv`;
    } else if (section === 'category') {
      csv =
        'Category,Units Sold,Revenue (INR),Share of Sales (%)\n' +
        visibleCategories
          .map(c => `"${c.name}",${c.unitsSold},${c.revenue.toFixed(2)},${c.sharePct.toFixed(1)}`)
          .join('\n');
      filename = `Sales_By_Category_${dateStamp}.csv`;
    } else {
      const totalSalesAll = pnlMetrics.grossRevenue;
      csv =
        'Customer,Orders,Sales (INR),Estimated Cost (INR),Profit (INR),Margin (%),Share (%)\n' +
        visibleCustomers
          .map(c => {
            const share = totalSalesAll > 0 ? (c.sales / totalSalesAll) * 100 : 0;
            return `"${c.name}",${c.orderCount},${c.sales.toFixed(2)},${c.cogs.toFixed(
              2
            )},${c.profit.toFixed(2)},${(Math.round(c.margin * 10) / 10).toFixed(
              1
            )},${share.toFixed(1)}`;
          })
          .join('\n');
      filename = `Sales_By_Customer_${dateStamp}.csv`;
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Unified Sales Controls Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <SegmentedSwitch
          options={options}
          value={section}
          onChange={setSection}
          onOptionIntent={next => {
            if (next === 'category') prefetchAnalyticsTab('sales', false);
          }}
          ariaLabel={t['analytics.sales.switchAriaLabel']}
          idPrefix="analytics-sales"
        />

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showZeroSales}
              onChange={e => setShowZeroSales(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>{t['analytics.toggle.showZeroSales']}</span>
          </label>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            className="h-8 px-3 text-xs bg-indigo-50 hover:bg-indigo-100 text-indigo-600 border-indigo-200 font-bold rounded-xl cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" />
            {t['analytics.sales.exportCsv']}
          </Button>
        </div>
      </div>

      {/* Active Sales View Panel: ONE chart above ONE table */}
      <div
        id={`analytics-sales-panel-${section}`}
        role="tabpanel"
        aria-labelledby={`analytics-sales-tab-${section}`}
        className="space-y-6"
      >
        {/* Single Chart Card per view */}
        <Card className="shadow-sm border-gray-200 bg-white min-w-0">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-indigo-600" />
              {section === 'product'
                ? t['analytics.sales.chart.productTitle']
                : section === 'category'
                ? t['analytics.sales.chart.categoryTitle']
                : t['analytics.sales.chart.customerTitle']}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-56 w-full mt-2">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={section}
                  initial={prefersReducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                  transition={fadeTransition}
                  className="h-full w-full"
                >
                  {section === 'product' && (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={productChartData}
                        margin={{ left: 4, right: 5, top: 10, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3eafa" />
                        <XAxis
                          dataKey="name"
                          style={{ fontSize: '9px', fontWeight: 'bold' }}
                          stroke="#526683"
                        />
                        <YAxis
                          tickLine={false}
                          style={{ fontSize: '9px' }}
                          width={41}
                          stroke="#526683"
                          label={{
                            value: 'Margin %',
                            angle: -90,
                            position: 'insideLeft',
                            style: { fontSize: '8px', fill: '#94A3B8' }
                          }}
                        />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (active && payload && payload.length) {
                              const p = payload[0].payload as { fullName: string; 'Margin %': number };
                              return (
                                <div className="bg-slate-800 text-white p-2.5 rounded-lg text-[10px] shadow-lg border border-slate-700">
                                  <p className="font-bold">{p.fullName}</p>
                                  <p className="mt-1">
                                    Margin:{' '}
                                    <span className="text-emerald-400 font-bold">{p['Margin %']}%</span>
                                  </p>
                                </div>
                              );
                            }
                            return null;
                          }}
                        />
                        <Bar
                          dataKey="Margin %"
                          fill="#145af0"
                          radius={[4, 4, 0, 0]}
                          barSize={28}
                          isAnimationActive={animateProductChart}
                        >
                          {productChartData.map((entry, index) => {
                            const marginVal = entry['Margin %'];
                            const barColor =
                              marginVal <= 0
                                ? '#EF4444'
                                : marginVal < 15
                                ? '#F59E0B'
                                : marginVal >= 40
                                ? '#10B981'
                                : '#4F46E5';
                            return <Cell key={`cell-${index}`} fill={barColor} />;
                          })}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}

                  {section === 'category' && (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={categoryChartData}
                        margin={{ left: 4, right: 10, top: 10, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3eafa" />
                        <XAxis
                          dataKey="name"
                          style={{ fontSize: '9px', fontWeight: 'bold' }}
                          stroke="#526683"
                        />
                        <YAxis
                          tickLine={false}
                          style={{ fontSize: '9px' }}
                          width={50}
                          stroke="#526683"
                          tickFormatter={v => `₹${(Number(v) / 1000).toFixed(0)}k`}
                        />
                        <Tooltip
                          formatter={(val: number | string) => [
                            formatCurrency(Number(val)),
                            t['analytics.sales.col.revenue']
                          ]}
                          contentStyle={{
                            borderRadius: '8px',
                            border: '1px solid #E2E8F0',
                            padding: '8px',
                            fontSize: '10px'
                          }}
                        />
                        <Bar
                          dataKey="Revenue"
                          fill="#4F46E5"
                          radius={[6, 6, 0, 0]}
                          maxBarSize={42}
                          isAnimationActive={animateCategoryChart}
                        >
                          {categoryChartData.map((_entry, index) => (
                            <Cell
                              key={`cat-cell-${index}`}
                              fill={CHART_PALETTE[index % CHART_PALETTE.length]}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}

                  {section === 'customer' && (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={customerChartData}
                        margin={{ left: 4, right: 10, top: 10, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3eafa" />
                        <XAxis
                          dataKey="name"
                          style={{ fontSize: '9px', fontWeight: 'bold' }}
                          stroke="#526683"
                        />
                        <YAxis
                          tickLine={false}
                          style={{ fontSize: '9px' }}
                          width={50}
                          stroke="#526683"
                          tickFormatter={v => `₹${(Number(v) / 1000).toFixed(0)}k`}
                        />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (active && payload && payload.length) {
                              const p = payload[0].payload as {
                                fullName: string;
                                Sales: number;
                                sharePct: number;
                              };
                              return (
                                <div className="bg-slate-800 text-white p-2.5 rounded-lg text-[10px] shadow-lg border border-slate-700">
                                  <p className="font-bold">{p.fullName}</p>
                                  <p className="mt-1">
                                    {t['analytics.sales.col.sales']}:{' '}
                                    <span className="text-indigo-300 font-bold">
                                      {formatCurrency(p.Sales)}
                                    </span>{' '}
                                    ({p.sharePct}%)
                                  </p>
                                </div>
                              );
                            }
                            return null;
                          }}
                        />
                        <Bar
                          dataKey="Sales"
                          fill="#4F46E5"
                          radius={[6, 6, 0, 0]}
                          maxBarSize={42}
                          isAnimationActive={animateCustomerChart}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </CardContent>
        </Card>

        {/* Single Merged Table Card */}
        <Card className="shadow-sm border-gray-200 bg-white min-w-0">
          <CardHeader className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
              <CardTitle className="text-sm font-bold text-slate-800">
                {section === 'product'
                  ? t['analytics.sales.byProduct']
                  : section === 'category'
                  ? t['analytics.sales.byCategory']
                  : t['analytics.sales.byCustomer']}
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                {section === 'product'
                  ? 'Average cost and selling price mapped to realized profit and margin.'
                  : section === 'category'
                  ? `${t['analytics.label.shareOfSales']} and units sold across categories.`
                  : 'Customer sales, estimated cost, profit, margin, and share of sales.'}
              </CardDescription>
            </div>

            {section === 'product' && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500 font-bold">Sort By:</span>
                <select
                  className="text-xs h-8 border border-slate-200 rounded-xl bg-slate-50 font-bold px-2.5 py-0.5 cursor-pointer text-slate-700"
                  value={sortField}
                  onChange={e => onSortFieldChange(e.target.value as ProductSortField)}
                >
                  <option value="revenue">Invoiced Profit (INR)</option>
                  <option value="margin">Margin Ratio (%)</option>
                  <option value="volume">Units/Qty Sold</option>
                </select>
                <button
                  type="button"
                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition cursor-pointer"
                  onClick={onToggleSortAsc}
                  title={sortAsc ? 'Sort Descending' : 'Sort Ascending'}
                >
                  <ArrowUpRight
                    className={`w-4 h-4 text-slate-600 transition ${sortAsc ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>
            )}
          </CardHeader>

          <CardContent className="p-0">
            {/* Persistent Table & TableHeader: only tbody crossfades between views */}
            <Table>
              <TableHeader className="bg-slate-50">
                {section === 'product' && (
                  <TableRow>
                    <TableHead className="font-bold text-xs">
                      {t['analytics.sales.col.product']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-center">
                      {t['analytics.sales.col.qtySold']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.avgCost']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.avgSellingPrice']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.revenue']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.profit']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-center">
                      {t['analytics.sales.col.margin']}
                    </TableHead>
                  </TableRow>
                )}

                {section === 'category' && (
                  <TableRow>
                    <TableHead className="font-bold text-xs">
                      {t['analytics.sales.col.category']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.unitsSold']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.revenue']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.shareOfSalesPct']}
                    </TableHead>
                  </TableRow>
                )}

                {section === 'customer' && (
                  <TableRow>
                    <TableHead className="font-bold text-xs">
                      {t['analytics.sales.col.customer']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-center">
                      {t['analytics.sales.col.orders']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.sales']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.estimatedCost']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.profit']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-center">
                      {t['analytics.sales.col.margin']}
                    </TableHead>
                    <TableHead className="font-bold text-xs text-right">
                      {t['analytics.sales.col.sharePct']}
                    </TableHead>
                  </TableRow>
                )}
              </TableHeader>

              <AnimatePresence mode="wait" initial={false}>
                <motion.tbody
                  key={section}
                  data-slot="table-body"
                  initial={prefersReducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                  transition={fadeTransition}
                  className="[&_tr:last-child]:border-0"
                >
                  {section === 'product' &&
                    (visibleProducts.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="py-10 text-center text-xs text-slate-400">
                          {t['analytics.sales.emptyRows']}
                        </TableCell>
                      </TableRow>
                    ) : (
                      visibleProducts.map(prod => {
                        const hasSales = prod.volume > 0;
                        return (
                          <TableRow key={prod.id} className="hover:bg-slate-50/20">
                            <TableCell className="py-3">
                              <div className="font-bold text-xs text-slate-800">{prod.name}</div>
                              <div className="text-[10px] text-gray-400 font-mono mt-0.5">
                                {prod.sku}
                              </div>
                            </TableCell>
                            <TableCell className="text-center font-semibold text-xs text-slate-700">
                              {prod.volume} {prod.unit}
                            </TableCell>
                            <TableCell className="text-right text-xs font-mono text-slate-500">
                              {hasSales ? formatCurrency(prod.unitCost) : '—'}
                            </TableCell>
                            <TableCell className="text-right text-xs font-mono text-slate-600 font-bold">
                              {hasSales ? formatCurrency(prod.unitPrice) : '—'}
                            </TableCell>
                            <TableCell className="text-right text-xs text-slate-700 font-medium">
                              {formatCurrency(prod.revenue)}
                            </TableCell>
                            <TableCell
                              className={`text-right text-xs font-bold ${
                                prod.profit >= 0 ? 'text-indigo-600' : 'text-rose-600'
                              }`}
                            >
                              {formatCurrency(prod.profit)}
                            </TableCell>
                            <TableCell className="text-center py-2">
                              <Badge
                                variant="outline"
                                className={`text-[10px] font-extrabold px-2.5 py-0.5 shadow-sm rounded-md border ${getMarginBadgeClass(
                                  prod.margin
                                )}`}
                              >
                                {Math.round(prod.margin * 10) / 10}%
                              </Badge>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    ))}

                  {section === 'category' &&
                    (visibleCategories.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="py-10 text-center text-xs text-slate-400">
                          {t['analytics.sales.emptyRows']}
                        </TableCell>
                      </TableRow>
                    ) : (
                      visibleCategories.map(cat => (
                        <TableRow key={cat.id} className="hover:bg-slate-50/20">
                          <TableCell className="py-3 font-bold text-xs text-slate-800">
                            {cat.name}
                          </TableCell>
                          <TableCell className="text-right text-xs font-mono text-slate-700">
                            {cat.unitsSold.toLocaleString('en-IN')}
                          </TableCell>
                          <TableCell className="text-right text-xs font-mono font-semibold text-slate-800">
                            {formatCurrency(cat.revenue)}
                          </TableCell>
                          <TableCell className="text-right text-xs font-mono font-bold text-indigo-600">
                            {cat.sharePct.toFixed(1)}%
                          </TableCell>
                        </TableRow>
                      ))
                    ))}

                  {section === 'customer' &&
                    (visibleCustomers.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="py-10 text-center text-xs text-slate-400">
                          {t['analytics.sales.emptyRows']}
                        </TableCell>
                      </TableRow>
                    ) : (
                      visibleCustomers.map(cust => {
                        const share =
                          pnlMetrics.grossRevenue > 0
                            ? (cust.sales / pnlMetrics.grossRevenue) * 100
                            : 0;
                        return (
                          <TableRow key={cust.id} className="hover:bg-slate-50/20">
                            <TableCell className="py-3">
                              <div className="font-bold text-xs text-slate-800">{cust.name}</div>
                              <div className="text-[9px] font-mono text-slate-400 mt-0.5">
                                {cust.email} | {cust.state}
                              </div>
                            </TableCell>
                            <TableCell className="text-center font-bold text-xs text-slate-600">
                              {cust.orderCount}
                            </TableCell>
                            <TableCell className="text-right text-xs font-mono font-semibold text-slate-800">
                              {formatCurrency(cust.sales)}
                            </TableCell>
                            <TableCell className="text-right text-xs font-mono text-slate-400 font-medium">
                              {formatCurrency(cust.cogs)}
                            </TableCell>
                            <TableCell
                              className={`text-right text-xs font-extrabold ${
                                cust.profit >= 0 ? 'text-indigo-600' : 'text-rose-600'
                              }`}
                            >
                              {formatCurrency(cust.profit)}
                            </TableCell>
                            <TableCell className="text-center py-2.5">
                              <Badge
                                variant="outline"
                                className={`text-[10px] font-extrabold px-2.5 py-0.5 shadow-sm rounded-md border ${getMarginBadgeClass(
                                  cust.margin
                                )}`}
                              >
                                {Math.round(cust.margin * 10) / 10}%
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right text-xs font-mono font-bold text-slate-700">
                              {Math.round(share * 10) / 10}%
                            </TableCell>
                          </TableRow>
                        );
                      })
                    ))}
                </motion.tbody>
              </AnimatePresence>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
});
