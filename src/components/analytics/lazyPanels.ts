import React from 'react';
import type { AnalyticsTabId, PlanningSectionId, StockCostSectionId } from './types';

const prefetchedLoaders = new Set<string>();

function runOnce<T>(key: string, loader: () => Promise<T>): Promise<T> {
  prefetchedLoaders.add(key);
  return loader();
}

export const loadFifoValuationPanel = () =>
  runOnce('fifo', () => import('../FifoValuationPanel'));

export const loadSalesForecastingPanel = () =>
  runOnce('sales_forecasting', () => import('../SalesForecastingPanel'));

export const loadCategorySalesPanel = () =>
  runOnce('category_sales', () => import('../CategorySalesPanel'));

export const loadCashFlowForecastPanel = () =>
  runOnce('cash_flow', () => import('../CashFlowForecastPanel'));

export const loadProductionReorderHistoryPanel = () =>
  runOnce('production_history', () => import('../ProductionReorderHistoryPanel'));

export const LazyFifoValuationPanel = React.lazy(loadFifoValuationPanel);
export const LazySalesForecastingPanel = React.lazy(loadSalesForecastingPanel);
export const LazyCategorySalesPanel = React.lazy(loadCategorySalesPanel);
export const LazyCashFlowForecastPanel = React.lazy(loadCashFlowForecastPanel);
export const LazyProductionReorderHistoryPanel = React.lazy(loadProductionReorderHistoryPanel);

function safePrefetch(key: string, loader: () => Promise<unknown>): void {
  if (prefetchedLoaders.has(key)) return;
  prefetchedLoaders.add(key);
  void loader().catch(() => {
    prefetchedLoaders.delete(key);
  });
}

export function prefetchStockCostSection(section: StockCostSectionId): void {
  if (section === 'valuation') {
    safePrefetch('fifo', loadFifoValuationPanel);
  } else {
    safePrefetch('production_history', loadProductionReorderHistoryPanel);
  }
}

export function prefetchPlanningSection(
  section: PlanningSectionId,
  canViewCashFlow: boolean
): void {
  if (section === 'sales_forecasting') {
    safePrefetch('sales_forecasting', loadSalesForecastingPanel);
  } else if (section === 'cash_flow' && canViewCashFlow) {
    safePrefetch('cash_flow', loadCashFlowForecastPanel);
  }
}

export function prefetchAnalyticsTab(tabId: AnalyticsTabId, canViewCashFlow: boolean): void {
  if (tabId === 'sales') {
    safePrefetch('category_sales', loadCategorySalesPanel);
  } else if (tabId === 'stock_cost') {
    safePrefetch('fifo', loadFifoValuationPanel);
    safePrefetch('production_history', loadProductionReorderHistoryPanel);
  } else if (tabId === 'planning') {
    safePrefetch('sales_forecasting', loadSalesForecastingPanel);
    if (canViewCashFlow) {
      safePrefetch('cash_flow', loadCashFlowForecastPanel);
    }
  }
}
