import React, { Suspense, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Activity, ArrowRightLeft, Briefcase, History } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Batch, InventoryItem, PurchaseOrder, Staff, VarianceAnalysis } from '../../types';
import { Language, LOCALES } from '../../locales';
import { AuditLogWriter } from '../../rules/permissions';
import { AdvancedSection } from './AdvancedSection';
import { SegmentedOption, SegmentedSwitch } from './SegmentedSwitch';
import { formatCurrency, StockCostSectionId } from './types';
import {
  LazyFifoValuationPanel,
  LazyProductionReorderHistoryPanel,
  prefetchStockCostSection
} from './lazyPanels';
import { PanelSkeleton } from './PanelSkeleton';
import { useChartFirstMount } from './useChartFirstMount';

type CostVarianceScope = 'current_orders' | 'past_runs';

interface StockCostTabProps {
  inventory: InventoryItem[];
  batches: Batch[];
  purchaseOrders: PurchaseOrder[];
  varianceAnalysis: VarianceAnalysis[];
  showManufacturingReports: boolean;
  language: Language;
  currentUser?: Staff;
  addAuditLog?: AuditLogWriter;
  adaptiveSettings: Record<string, number>;
  onApplyAdaptiveSettings: (settings: Record<string, number>) => void;
}

export const StockCostTab = React.memo(function StockCostTab({
  inventory,
  batches,
  purchaseOrders,
  varianceAnalysis,
  showManufacturingReports,
  language,
  currentUser,
  addAuditLog,
  adaptiveSettings,
  onApplyAdaptiveSettings
}: StockCostTabProps) {
  const t = LOCALES[language];
  const prefersReducedMotion = useReducedMotion();
  const [selectedSection, setSelectedSection] = useState<StockCostSectionId>('valuation');
  const [costScope, setCostScope] = useState<CostVarianceScope>('current_orders');
  const animateVarianceChart = useChartFirstMount('analytics-stock-cost-current-orders');

  const panelTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.2, ease: 'easeOut' as const };

  const activeSection: StockCostSectionId =
    !showManufacturingReports && selectedSection === 'cost_variance'
      ? 'valuation'
      : selectedSection;

  const sectionOptions: SegmentedOption<StockCostSectionId>[] = [
    {
      value: 'valuation',
      label: t['analytics.stockCost.valuation'],
      icon: <Briefcase className="w-3.5 h-3.5" />
    },
    ...(showManufacturingReports
      ? [
          {
            value: 'cost_variance' as const,
            label: t['analytics.stockCost.costVariance'],
            icon: <ArrowRightLeft className="w-3.5 h-3.5" />
          }
        ]
      : [])
  ];

  const scopeOptions: SegmentedOption<CostVarianceScope>[] = [
    {
      value: 'current_orders',
      label: t['analytics.costVariance.currentOrders'],
      icon: <ArrowRightLeft className="w-3.5 h-3.5" />
    },
    {
      value: 'past_runs',
      label: t['analytics.costVariance.pastRuns'],
      icon: <History className="w-3.5 h-3.5" />
    }
  ];

  const currentOrdersSummary = useMemo(() => {
    const totalPlanned = varianceAnalysis.reduce((sum, v) => sum + v.plannedAmount, 0);
    const totalActual = varianceAnalysis.reduce((sum, v) => sum + v.actualAmount, 0);
    const netVariance = varianceAnalysis.reduce((sum, v) => sum + v.variance, 0);
    const variancePct = totalPlanned > 0 ? (netVariance / totalPlanned) * 100 : 0;
    return {
      itemsCount: varianceAnalysis.length,
      totalPlanned,
      totalActual,
      netVariance,
      variancePct
    };
  }, [varianceAnalysis]);

  const currentOrdersChartData = useMemo(() => {
    return varianceAnalysis.map(v => ({
      name: v.itemName,
      Planned: v.plannedAmount,
      Actual: v.actualAmount
    }));
  }, [varianceAnalysis]);

  return (
    <div className="space-y-6">
      {showManufacturingReports && (
        <div className="flex items-center">
          <SegmentedSwitch
            options={sectionOptions}
            value={activeSection}
            onChange={setSelectedSection}
            onOptionIntent={prefetchStockCostSection}
            ariaLabel={t['analytics.stockCost.switchAriaLabel']}
            idPrefix="analytics-stock-cost"
          />
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {activeSection === 'valuation' && (
          <motion.div
            key="valuation"
            id="analytics-stock-cost-panel-valuation"
            role={showManufacturingReports ? 'tabpanel' : undefined}
            aria-labelledby={
              showManufacturingReports ? 'analytics-stock-cost-tab-valuation' : undefined
            }
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={panelTransition}
          >
            <Suspense fallback={<PanelSkeleton variant="valuation" />}>
              <LazyFifoValuationPanel
                inventory={inventory}
                batches={batches}
                purchaseOrders={purchaseOrders}
                language={language}
              />
            </Suspense>
          </motion.div>
        )}

        {activeSection === 'cost_variance' && showManufacturingReports && (
          <motion.div
            key="cost_variance"
            id="analytics-stock-cost-panel-cost_variance"
            role="tabpanel"
            aria-labelledby="analytics-stock-cost-tab-cost_variance"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={panelTransition}
            className="space-y-6"
          >
            {/* Clear Scope Switcher: Current orders | Past runs */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-gray-200 rounded-3xl p-4 shadow-sm">
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                  {t['analytics.stockCost.costVariance']}
                </p>
                <p className="text-[11px] text-slate-500">
                  {costScope === 'current_orders'
                    ? t['analytics.costVariance.scopeNoteCurrent']
                    : t['analytics.costVariance.scopeNotePast']}
                </p>
              </div>
              <SegmentedSwitch
                options={scopeOptions}
                value={costScope}
                onChange={setCostScope}
                onOptionIntent={scope => {
                  if (scope === 'past_runs') prefetchStockCostSection('cost_variance');
                }}
                ariaLabel={t['analytics.costVariance.scopeAriaLabel']}
                idPrefix="analytics-cost-scope"
              />
            </div>

            <AnimatePresence mode="wait" initial={false}>
              {costScope === 'current_orders' && (
                <motion.div
                  key="current_orders"
                  id="analytics-cost-scope-panel-current_orders"
                  role="tabpanel"
                  aria-labelledby="analytics-cost-scope-tab-current_orders"
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
                  transition={panelTransition}
                  className="space-y-6"
                >
                  {/* Single Summary Strip for Current Orders */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                    <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-1.5">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block">
                        {t['analytics.costVariance.itemsTracked']}
                      </span>
                      <h3 className="text-2xl font-black text-slate-800">
                        {currentOrdersSummary.itemsCount}
                      </h3>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-1.5">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block">
                        {t['analytics.costVariance.plannedCost']}
                      </span>
                      <h3 className="text-2xl font-black text-slate-800 font-mono">
                        {formatCurrency(currentOrdersSummary.totalPlanned)}
                      </h3>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-1.5">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block">
                        {t['analytics.costVariance.actualCost']}
                      </span>
                      <h3 className="text-2xl font-black text-slate-800 font-mono">
                        {formatCurrency(currentOrdersSummary.totalActual)}
                      </h3>
                    </div>

                    <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-1.5">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block">
                        {t['analytics.costVariance.netVariance']}
                      </span>
                      <h3
                        className={`text-2xl font-black font-mono ${
                          currentOrdersSummary.netVariance > 0 ? 'text-red-650' : 'text-emerald-600'
                        }`}
                      >
                        {currentOrdersSummary.netVariance > 0 ? '+' : ''}
                        {formatCurrency(currentOrdersSummary.netVariance)}
                      </h3>
                      <p className="text-[10px] text-slate-500 font-medium">
                        {currentOrdersSummary.variancePct > 0 ? '+' : ''}
                        {currentOrdersSummary.variancePct.toFixed(1)}%
                      </p>
                    </div>
                  </div>

                  {/* Single Planned vs Actual Chart */}
                  <Card className="shadow-sm border-gray-200 bg-white min-w-0">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-xs font-bold text-slate-850 uppercase tracking-wider flex items-center gap-1.5">
                        <Activity className="w-4 h-4 text-indigo-600" />
                        {t['analytics.costVariance.chartTitle']}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="h-60 w-full mt-2 text-xs">
                        {currentOrdersChartData.length === 0 ? (
                          <div className="h-full flex items-center justify-center text-slate-400">
                            No variance records currently established in system.
                          </div>
                        ) : (
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={currentOrdersChartData}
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
                                tickFormatter={val => `₹${(Number(val) / 1000).toFixed(0)}k`}
                              />
                              <Tooltip
                                formatter={(value: number | string) => formatCurrency(Number(value))}
                              />
                              <Legend wrapperStyle={{ fontSize: '10px' }} />
                              <Bar
                                dataKey="Planned"
                                name={t['analytics.costVariance.plannedCost']}
                                fill="#145af0"
                                radius={[4, 4, 0, 0]}
                                maxBarSize={36}
                                isAnimationActive={animateVarianceChart}
                              />
                              <Bar
                                dataKey="Actual"
                                name={t['analytics.costVariance.actualCost']}
                                fill="#10B981"
                                radius={[4, 4, 0, 0]}
                                maxBarSize={36}
                                isAnimationActive={animateVarianceChart}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        )}
                      </div>
                    </CardContent>
                  </Card>

                  {/* Single Table: Material Cost Variance Analysis (Manufacturing order logs removed) */}
                  <Card className="shadow-sm border-gray-200 bg-white min-w-0">
                    <CardHeader>
                      <CardTitle className="text-sm font-bold text-slate-800">
                        {t['analytics.costVariance.tableTitle']}
                      </CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Cumulative cost performance by item (Current orders).
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {varianceAnalysis.length === 0 ? (
                        <div className="py-12 text-center text-xs text-slate-400">
                          No variance records currently established in system. Plan and complete
                          manufacturer orders under Manufacturing Planner tab to initiate reports.
                        </div>
                      ) : (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Item Name</TableHead>
                              <TableHead>Planned Amount</TableHead>
                              <TableHead>Actual Amount</TableHead>
                              <TableHead>Variance Action</TableHead>
                              <TableHead>Performance Spread</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {varianceAnalysis.map(v => (
                              <TableRow key={v.itemId}>
                                <TableCell className="font-bold text-xs text-slate-800">
                                  {v.itemName}
                                </TableCell>
                                <TableCell className="text-xs font-mono">
                                  ₹{v.plannedAmount.toLocaleString()}
                                </TableCell>
                                <TableCell className="text-xs font-mono">
                                  ₹{v.actualAmount.toLocaleString()}
                                </TableCell>
                                <TableCell
                                  className={`text-xs font-black ${
                                    v.variance > 0 ? 'text-red-650' : 'text-emerald-600'
                                  }`}
                                >
                                  {v.variance > 0
                                    ? `+₹${v.variance.toLocaleString()}`
                                    : `-₹${Math.abs(v.variance).toLocaleString()}`}
                                </TableCell>
                                <TableCell>
                                  <div className="w-full bg-slate-100 rounded-full h-2 max-w-[150px]">
                                    <div
                                      className={`h-2 rounded-full ${
                                        v.variance > 0 ? 'bg-red-500' : 'bg-emerald-500'
                                      }`}
                                      style={{
                                        width: `${Math.min(
                                          100,
                                          (Math.abs(v.variance) / (v.plannedAmount || 1)) * 100
                                        )}%`
                                      }}
                                    />
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </CardContent>
                  </Card>

                  {/* Historical sub-tabs (Reorder Fit & Errors, Closed-Loop Optimizer) tucked in Advanced */}
                  <AdvancedSection
                    language={language}
                    description="Reorder Fit & Errors, Closed-Loop Optimizer"
                  >
                    <Suspense fallback={<PanelSkeleton variant="variance" />}>
                      <LazyProductionReorderHistoryPanel
                        inventory={inventory}
                        language={language}
                        currentUser={currentUser}
                        addAuditLog={addAuditLog}
                        adaptiveSettings={adaptiveSettings}
                        onApplyAdaptiveSettings={onApplyAdaptiveSettings}
                        viewMode="advanced_only"
                      />
                    </Suspense>
                  </AdvancedSection>
                </motion.div>
              )}

              {costScope === 'past_runs' && (
                <motion.div
                  key="past_runs"
                  id="analytics-cost-scope-panel-past_runs"
                  role="tabpanel"
                  aria-labelledby="analytics-cost-scope-tab-past_runs"
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
                  transition={panelTransition}
                >
                  <Suspense fallback={<PanelSkeleton variant="variance" />}>
                    <LazyProductionReorderHistoryPanel
                      inventory={inventory}
                      language={language}
                      currentUser={currentUser}
                      addAuditLog={addAuditLog}
                      adaptiveSettings={adaptiveSettings}
                      onApplyAdaptiveSettings={onApplyAdaptiveSettings}
                      viewMode="past_runs"
                    />
                  </Suspense>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
