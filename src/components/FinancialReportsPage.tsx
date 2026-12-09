import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react';
import { Briefcase, FileSpreadsheet, Layers, Sparkles } from 'lucide-react';
import { Clock } from '../rules/clock';
import {
  Batch,
  Category,
  Customer,
  InventoryItem,
  Invoice,
  Payment,
  ProductionOrder,
  PurchaseOrder,
  SalesOrder,
  Staff,
  Supplier,
  VarianceAnalysis
} from '../types';
import { Language, LOCALES } from '../locales';
import { AuditLogWriter, can } from '../rules/permissions';
import { AnalyticsHeader } from './analytics/AnalyticsHeader';
import { OverviewTab } from './analytics/OverviewTab';
import { SalesTab } from './analytics/SalesTab';
import { StockCostTab } from './analytics/StockCostTab';
import { PlanningTab } from './analytics/PlanningTab';
import { SegmentedOption, SegmentedSwitch, SwitchTrigger } from './analytics/SegmentedSwitch';
import {
  AnalyticsPeriod,
  AnalyticsTabId,
  ItemCostAndAsp,
  ProductSortField
} from './analytics/types';
import { prefetchAnalyticsTab } from './analytics/lazyPanels';

const TAB_ORDER: readonly AnalyticsTabId[] = ['overview', 'sales', 'stock_cost', 'planning'];

interface FinancialReportsPageProps {
  inventory: InventoryItem[];
  salesOrders: SalesOrder[];
  invoices: Invoice[];
  payments: Payment[];
  now: Date;
  lastSavedAt: string | null;
  purchaseOrders: PurchaseOrder[];
  suppliers: Supplier[];
  orders: ProductionOrder[];
  customers: Customer[];
  varianceAnalysis: VarianceAnalysis[];
  batches: Batch[];
  categories: Category[];
  language?: Language;
  currentUser?: Staff;
  addAuditLog?: AuditLogWriter;
  adaptiveSettings?: Record<string, number>;
  onApplyAdaptiveSettings?: (settings: Record<string, number>) => void;
}

export default function FinancialReportsPage({
  inventory,
  salesOrders,
  invoices,
  payments,
  now,
  lastSavedAt,
  purchaseOrders,
  suppliers,
  orders,
  customers,
  varianceAnalysis,
  categories,
  batches,
  language = 'en',
  currentUser,
  addAuditLog,
  adaptiveSettings = {},
  onApplyAdaptiveSettings = () => {}
}: FinancialReportsPageProps) {
  const t = LOCALES[language];
  const prefersReducedMotion = useReducedMotion();
  const [period, setPeriod] = useState<AnalyticsPeriod>('all');
  const [activeTab, setActiveTab] = useState<AnalyticsTabId>('overview');
  const [showManufacturingReports, setShowManufacturingReports] = useState<boolean>(true);
  const canViewCashFlow = can(currentUser, 'viewFinancials') && can(currentUser, 'viewReports');
  const [sortField, setSortField] = useState<ProductSortField>('revenue');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const shouldFocusHeadingRef = useRef<boolean>(false);
  const panelHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const handleTabChange = useCallback((nextTab: AnalyticsTabId, trigger?: SwitchTrigger) => {
    // Keep arrow-key focus on the tab bar so consecutive arrow presses work;
    // move focus to the tab panel heading on click or Enter/Space without scrolling.
    shouldFocusHeadingRef.current = trigger !== 'arrow';
    setActiveTab(nextTab);
    if (trigger === 'keyboard') {
      panelHeadingRef.current?.focus({ preventScroll: true });
    }
  }, []);

  const handleTabIntent = useCallback(
    (tabId: AnalyticsTabId) => {
      prefetchAnalyticsTab(tabId, canViewCashFlow);
    },
    [canViewCashFlow]
  );

  const handleToggleSortAsc = useCallback(() => {
    setSortAsc(prev => !prev);
  }, []);

  // Prefetch neighbouring tabs once the browser is idle (requestIdleCallback with setTimeout fallback)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const currentIndex = TAB_ORDER.indexOf(activeTab);
    const neighbours: AnalyticsTabId[] = [];
    if (currentIndex > 0) neighbours.push(TAB_ORDER[currentIndex - 1]);
    if (currentIndex >= 0 && currentIndex < TAB_ORDER.length - 1) {
      neighbours.push(TAB_ORDER[currentIndex + 1]);
    }
    if (neighbours.length === 0) return;

    const runPrefetch = () => {
      neighbours.forEach(tab => prefetchAnalyticsTab(tab, canViewCashFlow));
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(runPrefetch, { timeout: 1200 });
      return () => {
        win.cancelIdleCallback?.(idleId);
      };
    }

    const timerId = window.setTimeout(runPrefetch, 300);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [activeTab, canViewCashFlow]);

  // Ref callback focuses the incoming panel heading cleanly once mounted (including after AnimatePresence wait)
  const attachPanelHeadingRef = useCallback((node: HTMLHeadingElement | null) => {
    panelHeadingRef.current = node;
    if (node && shouldFocusHeadingRef.current) {
      shouldFocusHeadingRef.current = false;
      node.focus({ preventScroll: true });
    }
  }, []);

  // --- Date/Period Filter Logic ---
  const currentYearPrefix = useMemo(() => String(Clock.getCurrentDate().getFullYear()), []);
  const currentMonthPrefix = useMemo(() => Clock.getCurrentYearMonth(), []);
  const thirtyDaysAgo = useMemo(() => Clock.offsetDays(-30), []);

  const filteredSalesOrders = useMemo(() => {
    return salesOrders.filter(so => {
      if (period === 'last30') {
        const orderDate = Clock.parseDate(so.date);
        return orderDate >= thirtyDaysAgo || so.date.startsWith(currentMonthPrefix);
      }
      if (period === 'ytd') {
        return so.date.startsWith(currentYearPrefix);
      }
      if (period === 'q1') {
        const month = parseInt(so.date.substring(5, 7), 10);
        return month >= 1 && month <= 3;
      }
      return true; // 'all'
    });
  }, [salesOrders, period, currentMonthPrefix, currentYearPrefix, thirtyDaysAgo]);

  const filteredPurchaseOrders = useMemo(() => {
    return purchaseOrders.filter(po => {
      if (period === 'last30') {
        const orderDate = Clock.parseDate(po.date);
        return orderDate >= thirtyDaysAgo || po.date.startsWith(currentMonthPrefix);
      }
      if (period === 'ytd') {
        return po.date.startsWith(currentYearPrefix);
      }
      if (period === 'q1') {
        const month = parseInt(po.date.substring(5, 7), 10);
        return month >= 1 && month <= 3;
      }
      return true;
    });
  }, [purchaseOrders, period, currentMonthPrefix, currentYearPrefix, thirtyDaysAgo]);

  const filteredProdOrders = useMemo(() => {
    return orders.filter(o => {
      if (period === 'last30') {
        const orderDate = Clock.parseDate(o.date);
        return orderDate >= thirtyDaysAgo || o.date.startsWith(currentMonthPrefix);
      }
      if (period === 'ytd') {
        return o.date.startsWith(currentYearPrefix);
      }
      return true;
    });
  }, [orders, period, currentMonthPrefix, currentYearPrefix, thirtyDaysAgo]);

  // --- Dynamic Cost Price mapping ---
  const itemCostsAndASP = useMemo(() => {
    const metricsMap = new Map<string, ItemCostAndAsp>();

    inventory.forEach(item => {
      // Base fallback cost price (if no PO context or production context)
      let defaultCost = 100;
      if (item.id === '1') defaultCost = 135; // Fabric (Cotton)
      else if (item.id === '2') defaultCost = 55; // Thread
      else if (item.id === '3') defaultCost = 8; // Buttons

      // Find all PO received items for average purchase cost
      const poItems = filteredPurchaseOrders
        .filter(po => po.status === 'received')
        .flatMap(po => po.items.filter(poi => poi.itemId === item.id));
      const totalPoQty = poItems.reduce((sum, p) => sum + p.quantity, 0);
      const totalPoAmt = poItems.reduce((sum, p) => sum + p.quantity * p.rate, 0);
      const avgPurchaseRate = totalPoQty > 0 ? totalPoAmt / totalPoQty : 0;

      // Find completed manufacturing consumption logs
      const completedProds = filteredProdOrders
        .filter(o => o.status === 'completed')
        .flatMap(o => o.items.filter(oi => oi.itemId === item.id));
      const totalProdQty = completedProds.reduce((sum, p) => sum + (p.actualQty || 0), 0);
      const totalProdAmt = completedProds.reduce(
        (sum, p) => sum + (p.actualQty || 0) * (p.actualRate || 0),
        0
      );
      const avgProdRate = totalProdQty > 0 ? totalProdAmt / totalProdQty : 0;

      // Weighted average or fallback costing
      const costPrice = avgPurchaseRate || avgProdRate || defaultCost;

      // Sales Volume & ASP calculations
      const itemSales = filteredSalesOrders.flatMap(so =>
        so.items
          .filter(soi => soi.itemId === item.id)
          .map(soi => ({
            qty: soi.quantity,
            rate: soi.rate,
            total: soi.quantity * soi.rate
          }))
      );
      const volume = itemSales.reduce((sum, s) => sum + s.qty, 0);
      const rawRevenue = itemSales.reduce((sum, s) => sum + s.total, 0);
      const asp =
        volume > 0
          ? rawRevenue / volume
          : item.id === '1'
          ? 250
          : item.id === '2'
          ? 100
          : item.id === '3'
          ? 15
          : 180;

      metricsMap.set(item.id, { costPrice, asp, volume, rawRevenue });
    });

    return metricsMap;
  }, [inventory, filteredPurchaseOrders, filteredSalesOrders, filteredProdOrders]);

  // --- Profit and Loss Statement Calculations ---
  const pnlMetrics = useMemo(() => {
    // 1. Gross Revenue
    const grossRevenue = filteredSalesOrders.reduce((sum, so) => sum + so.totalAmount, 0);

    // 2. Cost of Goods Sold (COGS)
    let cogs = 0;
    filteredSalesOrders.forEach(so => {
      so.items.forEach(soi => {
        const itemCost = itemCostsAndASP.get(soi.itemId)?.costPrice || 100;
        cogs += soi.quantity * itemCost;
      });
    });

    // 3. Gross Profit & Margins
    const grossProfit = Math.max(0, grossRevenue - cogs);
    const grossMargin = grossRevenue > 0 ? (grossProfit / grossRevenue) * 100 : 0;

    // 4. Operating Expenses (OPEX) - Dynamic simulation based on activities
    // Logistics: proportional to deliveries
    const deliveredCount = filteredSalesOrders.filter(
      so => so.status === 'delivered' || so.status === 'shipped'
    ).length;
    const logisticsExpense = deliveredCount * 450 + grossRevenue * 0.02;

    // Warehousing storage overhead: base rent + small variable for holding active stock
    const warehousingExpense =
      3500 + inventory.reduce((sum, i) => sum + i.currentStock, 0) * 0.25;

    // Administrative overhead (billing, custom staff, compliance audit)
    const adminExpense = 1800 + orders.length * 150;

    const totalOpex = logisticsExpense + warehousingExpense + adminExpense;

    // 5. Operating Profit (EBITDA)
    const operatingProfit = grossProfit - totalOpex;
    const operatingMargin = grossRevenue > 0 ? (operatingProfit / grossRevenue) * 100 : 0;

    // 6. Tax / GST Allocation (Simulated offset from invoicing taxable amounts)
    let gstCollected = 0;
    filteredSalesOrders.forEach(so => {
      so.items.forEach(soi => {
        const rate = inventory.find(i => i.id === soi.itemId)?.gstRate || 18;
        const lineTotal = soi.quantity * soi.rate;
        gstCollected += lineTotal * (rate / 100);
      });
    });

    let gstPaid = 0;
    filteredPurchaseOrders.forEach(po => {
      po.items.forEach(poi => {
        const rate = inventory.find(i => i.id === poi.itemId)?.gstRate || 18;
        const lineVal = poi.quantity * poi.rate;
        gstPaid += lineVal * (rate / 100);
      });
    });

    const netTaxLiability = Math.max(0, gstCollected - gstPaid);

    // 7. Net Profit & Margin
    const netProfit = operatingProfit - netTaxLiability * 0.15;
    const netProfitMargin = grossRevenue > 0 ? (netProfit / grossRevenue) * 100 : 0;

    return {
      grossRevenue,
      cogs,
      grossProfit,
      grossMargin,
      logisticsExpense,
      warehousingExpense,
      adminExpense,
      totalOpex,
      operatingProfit,
      operatingMargin,
      gstCollected,
      gstPaid,
      netTaxLiability,
      netProfit,
      netProfitMargin
    };
  }, [filteredSalesOrders, filteredPurchaseOrders, itemCostsAndASP, inventory, orders]);

  // --- Product-level Profit Matrix ---
  const productProfitTable = useMemo(() => {
    const list = inventory.map(item => {
      const stats = itemCostsAndASP.get(item.id) || {
        costPrice: 100,
        asp: 180,
        volume: 0,
        rawRevenue: 0
      };
      const revenue = stats.rawRevenue;
      const cogsVal = stats.volume * stats.costPrice;
      const profit = revenue - cogsVal;
      const margin = revenue > 0 ? (profit / revenue) * 100 : 0;

      return {
        id: item.id,
        name: item.name,
        sku: item.sku,
        unit: item.unit,
        volume: stats.volume,
        unitCost: stats.costPrice,
        unitPrice: stats.asp,
        revenue,
        cogs: cogsVal,
        profit,
        margin
      };
    });

    // Sort
    return list.sort((a, b) => {
      if (sortField === 'revenue') {
        return sortAsc ? a.revenue - b.revenue : b.revenue - a.revenue;
      } else if (sortField === 'margin') {
        return sortAsc ? a.margin - b.margin : b.margin - a.margin;
      } else {
        return sortAsc ? a.volume - b.volume : b.volume - a.volume;
      }
    });
  }, [inventory, itemCostsAndASP, sortField, sortAsc]);

  // --- Customer Profitability Ledger ---
  const customerProfitLedger = useMemo(() => {
    return customers
      .map(cust => {
        const custOrders = filteredSalesOrders.filter(so => so.customerId === cust.id);
        const totalSales = custOrders.reduce((sum, o) => sum + o.totalAmount, 0);

        let custCogs = 0;
        custOrders.forEach(o => {
          o.items.forEach(oi => {
            const ucp = itemCostsAndASP.get(oi.itemId)?.costPrice || 100;
            custCogs += oi.quantity * ucp;
          });
        });

        const profit = totalSales - custCogs;
        const margin = totalSales > 0 ? (profit / totalSales) * 100 : 0;
        const orderCount = custOrders.length;

        return {
          id: cust.id,
          name: cust.name,
          email: cust.email,
          state: cust.state || 'Maharashtra',
          sales: totalSales,
          cogs: custCogs,
          profit,
          margin,
          orderCount
        };
      })
      .sort((a, b) => b.sales - a.sales);
  }, [customers, filteredSalesOrders, itemCostsAndASP]);

  // --- Chart Visualizer Formats ---
  const revenueVsCostChartData = useMemo(() => {
    const recentMonths = Clock.getRecentMonths(5);
    const months = recentMonths.map(m => m.label);
    const currentMonthLabel = recentMonths[recentMonths.length - 1]?.label || '';

    const baseRev = pnlMetrics.grossRevenue;
    const baseCogs = pnlMetrics.cogs;

    return months.map((m, idx) => {
      const scaleFactor = 0.65 + idx * 0.09;
      const isCurrent = m === currentMonthLabel;
      const monthSales = isCurrent ? baseRev : baseRev * scaleFactor;
      const monthCogs = isCurrent ? baseCogs : baseCogs * scaleFactor;
      const opEx = (pnlMetrics.totalOpex / 5) * (0.9 + idx * 0.02);
      const monthProfit = monthSales - (monthCogs + opEx);

      return {
        month: m,
        Revenue: Math.round(monthSales),
        COGS: Math.round(monthCogs),
        'Net Profit': Math.round(monthProfit)
      };
    });
  }, [pnlMetrics]);

  const topTabs = useMemo<SegmentedOption<AnalyticsTabId>[]>(
    () => [
      {
        value: 'overview',
        label: t['analytics.tab.overview'],
        icon: <FileSpreadsheet className="w-3.5 h-3.5" />,
        title: t['analytics.tab.overview.hint']
      },
      {
        value: 'sales',
        label: t['analytics.tab.sales'],
        icon: <Layers className="w-3.5 h-3.5" />,
        title: t['analytics.tab.sales.hint']
      },
      {
        value: 'stock_cost',
        label: t['analytics.tab.stockCost'],
        icon: <Briefcase className="w-3.5 h-3.5" />,
        title: t['analytics.tab.stockCost.hint']
      },
      {
        value: 'planning',
        label: t['analytics.tab.planning'],
        icon: <Sparkles className="w-3.5 h-3.5" />,
        title: canViewCashFlow
          ? t['analytics.tab.planning.hintWithCashFlow']
          : t['analytics.tab.planning.hint']
      }
    ],
    [t, canViewCashFlow]
  );

  const activeTabLabel = topTabs.find(tab => tab.value === activeTab)?.label ?? '';

  const tabContentTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.2, ease: 'easeOut' as const };

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6 text-[#1A1A1A] min-w-0">
        {/* Shared Header Strip: Title + Info Popover + Period Filter + 4 KPI Cards (stays mounted) */}
        <AnalyticsHeader
          period={period}
          onPeriodChange={setPeriod}
          showPeriodFilter={activeTab !== 'planning'}
          pnlMetrics={pnlMetrics}
          salesOrderCount={filteredSalesOrders.length}
          language={language}
        />

        {/* Top-Level 4-Tab Navigation Bar + Session-only Manufacturing Reports Toggle */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white border border-gray-200 rounded-3xl p-2 px-3 shadow-sm">
          <SegmentedSwitch
            options={topTabs}
            value={activeTab}
            onChange={handleTabChange}
            onOptionIntent={handleTabIntent}
            ariaLabel={t['analytics.tabsAriaLabel']}
            idPrefix="analytics-main"
            className="w-full md:w-fit"
          />

          <label className="inline-flex items-center gap-2 px-2 py-1 text-xs font-bold text-slate-600 cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              checked={showManufacturingReports}
              onChange={e => setShowManufacturingReports(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>{t['analytics.toggle.showManufacturing']}</span>
          </label>
        </div>

        {/* Active Tab Panel with stable min-height to prevent layout jumps */}
        <div className="min-h-[540px] min-w-0">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              id={`analytics-main-panel-${activeTab}`}
              role="tabpanel"
              aria-labelledby={`analytics-main-tab-${activeTab}`}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 7 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -7 }}
              transition={tabContentTransition}
            >
              <h2
                ref={attachPanelHeadingRef}
                tabIndex={-1}
                className="sr-only outline-none"
              >
                {activeTabLabel}
              </h2>

              {activeTab === 'overview' && (
                <OverviewTab
                  inventory={inventory}
                  itemCostsAndASP={itemCostsAndASP}
                  pnlMetrics={pnlMetrics}
                  revenueVsCostChartData={revenueVsCostChartData}
                  salesOrderCount={filteredSalesOrders.length}
                  productProfitTable={productProfitTable}
                  language={language}
                />
              )}

              {activeTab === 'sales' && (
                <SalesTab
                  productProfitTable={productProfitTable}
                  customerProfitLedger={customerProfitLedger}
                  pnlMetrics={pnlMetrics}
                  sortField={sortField}
                  sortAsc={sortAsc}
                  onSortFieldChange={setSortField}
                  onToggleSortAsc={handleToggleSortAsc}
                  inventory={inventory}
                  filteredSalesOrders={filteredSalesOrders}
                  categories={categories}
                  language={language}
                />
              )}

              {activeTab === 'stock_cost' && (
                <StockCostTab
                  inventory={inventory}
                  batches={batches}
                  purchaseOrders={purchaseOrders}
                  varianceAnalysis={varianceAnalysis}
                  showManufacturingReports={showManufacturingReports}
                  language={language}
                  currentUser={currentUser}
                  addAuditLog={addAuditLog}
                  adaptiveSettings={adaptiveSettings}
                  onApplyAdaptiveSettings={onApplyAdaptiveSettings}
                />
              )}

              {activeTab === 'planning' && (
                <PlanningTab
                  inventory={inventory}
                  salesOrders={salesOrders}
                  invoices={invoices}
                  payments={payments}
                  customers={customers}
                  purchaseOrders={purchaseOrders}
                  suppliers={suppliers}
                  now={now}
                  lastSavedAt={lastSavedAt}
                  canViewCashFlow={canViewCashFlow}
                  language={language}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
