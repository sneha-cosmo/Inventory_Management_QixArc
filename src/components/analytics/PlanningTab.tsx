import React, { Suspense, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { DollarSign, Sparkles } from 'lucide-react';
import {
  Customer,
  InventoryItem,
  Invoice,
  Payment,
  PurchaseOrder,
  SalesOrder,
  Supplier
} from '../../types';
import { Language, LOCALES } from '../../locales';
import { SegmentedOption, SegmentedSwitch } from './SegmentedSwitch';
import { PlanningSectionId } from './types';
import {
  LazyCashFlowForecastPanel,
  LazySalesForecastingPanel,
  prefetchPlanningSection
} from './lazyPanels';
import { PanelSkeleton } from './PanelSkeleton';

interface PlanningTabProps {
  inventory: InventoryItem[];
  salesOrders: SalesOrder[];
  invoices: Invoice[];
  payments: Payment[];
  customers: Customer[];
  purchaseOrders: PurchaseOrder[];
  suppliers: Supplier[];
  now: Date;
  lastSavedAt: string | null;
  canViewCashFlow: boolean;
  language: Language;
}

export const PlanningTab = React.memo(function PlanningTab({
  inventory,
  salesOrders,
  invoices,
  payments,
  customers,
  purchaseOrders,
  suppliers,
  now,
  lastSavedAt,
  canViewCashFlow,
  language
}: PlanningTabProps) {
  const t = LOCALES[language];
  const prefersReducedMotion = useReducedMotion();
  const [selectedSection, setSelectedSection] = useState<PlanningSectionId>('sales_forecasting');
  const activeSection: PlanningSectionId =
    selectedSection === 'cash_flow' && !canViewCashFlow ? 'sales_forecasting' : selectedSection;

  const panelTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.2, ease: 'easeOut' as const };

  const options: SegmentedOption<PlanningSectionId>[] = [
    {
      value: 'sales_forecasting',
      label: t['analytics.planning.salesForecasting'],
      icon: <Sparkles className="w-3.5 h-3.5" />
    },
    ...(canViewCashFlow
      ? [
          {
            value: 'cash_flow' as const,
            label: t['analytics.planning.cashFlowForecast'],
            icon: <DollarSign className="w-3.5 h-3.5" />
          }
        ]
      : [])
  ];

  return (
    <div className="space-y-6">
      {canViewCashFlow && (
        <div className="flex items-center">
          <SegmentedSwitch
            options={options}
            value={activeSection}
            onChange={setSelectedSection}
            onOptionIntent={next => prefetchPlanningSection(next, canViewCashFlow)}
            ariaLabel={t['analytics.planning.switchAriaLabel']}
            idPrefix="analytics-planning"
          />
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {activeSection === 'sales_forecasting' && (
          <motion.div
            key="sales_forecasting"
            id="analytics-planning-panel-sales_forecasting"
            role={canViewCashFlow ? 'tabpanel' : undefined}
            aria-labelledby={
              canViewCashFlow ? 'analytics-planning-tab-sales_forecasting' : undefined
            }
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={panelTransition}
          >
            <Suspense fallback={<PanelSkeleton variant="forecast" />}>
              <LazySalesForecastingPanel
                inventory={inventory}
                salesOrders={salesOrders}
                language={language}
              />
            </Suspense>
          </motion.div>
        )}

        {activeSection === 'cash_flow' && canViewCashFlow && (
          <motion.div
            key="cash_flow"
            id="analytics-planning-panel-cash_flow"
            role="tabpanel"
            aria-labelledby="analytics-planning-tab-cash_flow"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -6 }}
            transition={panelTransition}
          >
            <Suspense fallback={<PanelSkeleton variant="cash_flow" />}>
              <LazyCashFlowForecastPanel
                invoices={invoices}
                payments={payments}
                salesOrders={salesOrders}
                customers={customers}
                purchaseOrders={purchaseOrders}
                suppliers={suppliers}
                now={now}
                lastSavedAt={lastSavedAt}
                language={language}
              />
            </Suspense>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});
