export type AnalyticsPeriod = 'all' | 'last30' | 'q1' | 'ytd';

export type AnalyticsTabId = 'overview' | 'sales' | 'stock_cost' | 'planning';

export type SalesSectionId = 'product' | 'category' | 'customer';

export type StockCostSectionId = 'valuation' | 'cost_variance';

export type PlanningSectionId = 'sales_forecasting' | 'cash_flow';

export type ProductSortField = 'revenue' | 'margin' | 'volume';

export interface ItemCostAndAsp {
  costPrice: number;
  asp: number;
  volume: number;
  rawRevenue: number;
}

export interface PnlMetrics {
  grossRevenue: number;
  cogs: number;
  grossProfit: number;
  grossMargin: number;
  logisticsExpense: number;
  warehousingExpense: number;
  adminExpense: number;
  totalOpex: number;
  operatingProfit: number;
  operatingMargin: number;
  gstCollected: number;
  gstPaid: number;
  netTaxLiability: number;
  netProfit: number;
  netProfitMargin: number;
}

export interface ProductProfitRow {
  id: string;
  name: string;
  sku: string;
  unit: string;
  volume: number;
  unitCost: number;
  unitPrice: number;
  revenue: number;
  cogs: number;
  profit: number;
  margin: number;
}

export interface CustomerProfitRow {
  id: string;
  name: string;
  email: string;
  state: string;
  sales: number;
  cogs: number;
  profit: number;
  margin: number;
  orderCount: number;
}

export interface RevenueVsCostPoint {
  month: string;
  Revenue: number;
  COGS: number;
  'Net Profit': number;
}

export interface ProductMarginChartPoint {
  name: string;
  'Margin %': number;
  'Revenue (₹)': number;
  fullName: string;
}

export interface CategorySalesRow {
  id: string;
  name: string;
  unitsSold: number;
  revenue: number;
  sharePct: number;
}

export function getMarginBadgeClass(margin: number): string {
  if (margin <= 0) return 'bg-red-100 text-red-850 border-red-200';
  if (margin < 15) return 'bg-amber-100 text-amber-800 border-amber-200';
  if (margin >= 40) return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  return 'bg-indigo-100 text-indigo-800 border-indigo-200';
}

export function formatCurrency(val: number): string {
  return '₹' + Math.round(val).toLocaleString('en-IN');
}
