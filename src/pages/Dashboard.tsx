import { canViewAuditHistory } from '../rules/auditAccess';
import React from 'react';
import {
  TrendingUp,
  ArrowUpRight,
  ArrowDownRight,
  AlertTriangle,
  ShoppingCart,
  Truck,
  ShieldCheck,
  BarChart3,
  Package,
  FilePlus2,
  Activity,
  ArrowRight
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  PieChart,
  Pie,
  Cell
} from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatCard } from '../components/shared/StatCard';
import { AuditLog, InventoryItem, PurchaseOrder, ReorderPrediction, Staff, VarianceAnalysis } from '../types';
import { LOCALES, Language } from '../locales';
import { formatCurrency } from '../rules/valuation';
import { useActionGate } from '../hooks/useInventoryStore';
import { draftPoBlockReason } from '../rules/reorderPo';
import { getDraftPoBlockTooltip } from '../components/DraftPoDialog';

export interface DashboardPageProps {
  inventory: InventoryItem[];
  auditLogs: AuditLog[];
  onViewAudit: () => void;
  reorderPredictions: ReorderPrediction[];
  varianceAnalysis: VarianceAnalysis[];
  totalStats: {
    totalPlanned: number;
    totalActual: number;
    totalVariance: number;
    itemsToReorder: number;
    totalSales: number;
    totalPurchases: number;
    netProfit: number;
  };
  language: Language;
  purchaseOrders?: PurchaseOrder[];
  currentUser?: Staff;
  onRequestDraftPo?: (item: InventoryItem) => void;
}

export default function DashboardPage({
  inventory,
  auditLogs,
  onViewAudit,
  reorderPredictions,
  varianceAnalysis,
  totalStats,
  language,
  purchaseOrders = [],
  currentUser,
  onRequestDraftPo
}: DashboardPageProps) {
  const t = LOCALES[language];
  const draftPoGate = useActionGate(currentUser, 'createDraftPoFromAlert', language);

  const stockChart = [
    { name: language === 'ta' ? 'மறுஆர்டர் தேவை' : 'Needs reorder', value: totalStats.itemsToReorder, color: '#7658f6' },
    { name: language === 'ta' ? 'மறுஆர்டர் தேவையில்லை' : 'Above reorder alert', value: inventory.length - totalStats.itemsToReorder, color: '#1475f8' }
  ];
  const showAuditHistory = canViewAuditHistory(currentUser);
  const recentActivity = [...(showAuditHistory ? auditLogs : [])]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    .slice(0, 4);

  return (
    <div className="inv-dashboard space-y-5">
      <div className="inv-kpi-grid">
        <StatCard
          appearance="dashboard"
          title={language === 'ta' ? 'மொத்த பொருட்கள்' : 'Total Items'}
          value={inventory.length.toLocaleString()}
          icon={<Package className="text-blue-600" />}
        />
        <StatCard
          appearance="dashboard"
          title={language === 'ta' ? 'மொத்த விற்பனை' : 'Total Sales'}
          value={`₹${totalStats.totalSales.toLocaleString()}`}
          subtitle={language === 'ta' ? 'விற்பனை ஆர்டர்களிலிருந்து வருவாய்' : 'Revenue from Sales Orders'}
          icon={<ShoppingCart className="text-green-600" />}
        />
        <StatCard
          appearance="dashboard"
          title={language === 'ta' ? 'மொத்த கொள்முதல்' : 'Total Purchases'}
          value={`₹${totalStats.totalPurchases.toLocaleString()}`}
          icon={<Truck className="text-violet-600" />}
        />
        <StatCard
          appearance="dashboard"
          title={t.reorderAlerts}
          value={totalStats.itemsToReorder.toString()}
          subtitle={language === 'ta' ? 'மறுஆர்டர் வரம்பிற்கு கீழே உள்ள பொருட்கள்' : 'Items below reorder level'}
          trend={totalStats.itemsToReorder > 0 ? 'down' : 'up'}
          icon={<AlertTriangle className={totalStats.itemsToReorder > 0 ? 'text-amber-600' : 'text-green-600'} />}
        />
      </div>

      <div className="inv-dashboard-overview">
        {/* Variance Chart */}
        <Card className="inv-dashboard-card">
          <CardHeader>
            <CardTitle>Cost Variance by Item</CardTitle>
            <CardDescription>Comparison of planned vs actual costs</CardDescription>
          </CardHeader>
          <CardContent className="h-[235px]">
            {varianceAnalysis.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-slate-400">
                <BarChart3 className="w-10 h-10 mb-2 opacity-40" />
                <p className="text-sm font-medium">No completed production orders available to analyze cost variance.</p>
                <p className="text-xs text-slate-400 mt-1">Complete planned work orders to view planned vs actual cost performance.</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={varianceAnalysis}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                  <XAxis dataKey="itemName" axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
                  <Tooltip
                    cursor={{ fill: '#F3F4F6' }}
                    contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                  />
                  <Legend />
                  <Bar name="Planned" dataKey="plannedAmount" fill="#6151f4" radius={[4, 4, 0, 0]} />
                  <Bar name="Actual" dataKey="actualAmount" fill="#05a7e9" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card className="inv-dashboard-card">
          <CardHeader>
            <CardTitle>{language === 'ta' ? 'இருப்பு விநியோகம்' : 'Inventory Distribution'}</CardTitle>
            <CardDescription>{language === 'ta' ? 'மறுஆர்டர் நிலை' : 'By reorder alert'}</CardDescription>
          </CardHeader>
          <CardContent>
            {inventory.length > 0 && (
              <div className="inv-donut">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={stockChart} dataKey="value" nameKey="name" innerRadius="60%" outerRadius="82%" stroke="none" isAnimationActive={false}>
                      {stockChart.map(segment => <Cell key={segment.name} fill={segment.color} />)}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <strong aria-hidden="true">{inventory.length.toLocaleString()}</strong>
              </div>
            )}
            <ul className="inv-chart-legend">
              {stockChart.map(segment => (
                <li key={segment.name}>
                  <span style={{ backgroundColor: segment.color }} aria-hidden="true" />
                  {segment.name}
                  <b>{segment.value.toLocaleString()}</b>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        {showAuditHistory && <Card className="inv-dashboard-card">
          <CardHeader><CardTitle>{language === 'ta' ? 'சமீபத்திய செயல்பாடு' : 'Recent Activity'}</CardTitle></CardHeader>
          <CardContent className="flex flex-1 flex-col">
            {recentActivity.length ? (
              <ul className="inv-activity">
                {recentActivity.map(entry => (
                  <li key={entry.id}>
                    <span className="inv-activity-icon"><Activity size={15} aria-hidden="true" /></span>
                    <div>
                      <strong>{entry.action}</strong>
                      <span title={entry.details}>{entry.details}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">{language === 'ta' ? 'செயல்பாடு இல்லை' : 'No activity yet'}</p>}
            <Button variant="ghost" className="mt-auto self-end text-primary" onClick={onViewAudit}>
              {t.auditLogs} <ArrowRight size={15} />
            </Button>
          </CardContent>
        </Card>}
      </div>

      <div className="inv-secondary-kpis">
        <StatCard
          appearance="dashboard"
          title={language === 'ta' ? 'மொத்த செலவுகள்' : 'Total Costs'}
          value={`₹${(totalStats.totalPurchases + totalStats.totalActual).toLocaleString()}`}
          subtitle={language === 'ta' ? 'கொள்முதல் + உற்பத்தி செலவுகள்' : 'Purchases + Production Costs'}
          icon={<Truck className="text-red-600" />}
        />
        <StatCard
          appearance="dashboard"
          title={t.totalPlannedCost}
          value={`₹${totalStats.totalPlanned.toLocaleString()}`}
          icon={<TrendingUp className="text-blue-600" />}
        />
        <StatCard
          appearance="dashboard"
          title={t.totalActualCost}
          value={`₹${totalStats.totalActual.toLocaleString()}`}
          icon={<TrendingUp className="text-indigo-600" />}
        />
        <StatCard
          appearance="dashboard"
          title={t.totalVariance}
          value={`₹${Math.abs(totalStats.totalVariance).toLocaleString()}`}
          subtitle={totalStats.totalVariance > 0 ? (language === 'ta' ? 'கூடுதல் செலவு (இழப்பு)' : 'Extra Cost (Loss)') : (language === 'ta' ? 'சேமிப்பு (லாபம்)' : 'Savings (Profit)')}
          trend={totalStats.totalVariance > 0 ? 'down' : 'up'}
          icon={totalStats.totalVariance > 0 ? <ArrowUpRight className="text-red-600" /> : <ArrowDownRight className="text-green-600" />}
        />
        <StatCard
          appearance="dashboard"
          title={language === 'ta' ? 'நிகர லாபம் / இழப்பு' : 'Net Profit / Loss'}
          value={formatCurrency(totalStats.netProfit)}
          subtitle={totalStats.netProfit >= 0 ? (language === 'ta' ? 'நிகர ஆதாயம்' : 'Net Gain') : (language === 'ta' ? 'நிகர இழப்பு' : 'Net Loss')}
          trend={totalStats.netProfit >= 0 ? 'up' : 'down'}
          icon={<ShieldCheck className={totalStats.netProfit >= 0 ? 'text-green-600' : 'text-red-600'} />}
        />
      </div>

      <div className="inv-stock-overview">
        {/* Critical Alerts */}
        <Card className="inv-dashboard-card">
          <CardHeader>
            <CardTitle>Critical Reorders</CardTitle>
            <CardDescription>Immediate action required</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {reorderPredictions.filter(p => p.needsReorder).length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <div className="bg-green-100 p-3 rounded-full mb-3">
                  <Package className="text-green-600 w-6 h-6" />
                </div>
                <p className="text-sm font-medium text-gray-600">All stock levels healthy</p>
              </div>
            ) : (
              reorderPredictions.filter(p => p.needsReorder).map(p => {
                const item = inventory.find(i => i.id === p.itemId);
                const isCritical = item && item.currentStock < item.minStock;
                const blockReason = item ? draftPoBlockReason(item, purchaseOrders) : 'not_below_reorder';
                const canClick = Boolean(item && onRequestDraftPo && draftPoGate.allowed && blockReason === null);
                const disabledTooltip = !draftPoGate.allowed
                  ? draftPoGate.reason
                  : blockReason
                    ? getDraftPoBlockTooltip(blockReason, language)
                    : '';

                return (
                  <div
                    key={p.itemId}
                    className={`p-4 rounded-xl border space-y-3 ${
                      isCritical ? 'bg-red-50 border-red-100' : 'bg-orange-50 border-orange-100'
                    }`}
                  >
                    <div className="flex justify-between items-center gap-2">
                      <div className="min-w-0">
                        <p className={`font-semibold truncate ${isCritical ? 'text-red-900' : 'text-orange-900'}`}>{p.itemName}</p>
                        <p className={`text-xs ${isCritical ? 'text-red-700' : 'text-orange-700'}`}>Stock: {p.currentStock} | Level: {p.reorderLevel}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className={`text-xs font-bold uppercase ${isCritical ? 'text-red-900' : 'text-orange-900'}`}>Reorder</p>
                        <p className={`text-lg font-bold ${isCritical ? 'text-red-900' : 'text-orange-900'}`}>{p.reorderQuantity}</p>
                      </div>
                    </div>

                    {item && onRequestDraftPo && (
                      <div className="flex justify-end">
                        {canClick ? (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => onRequestDraftPo(item)}
                            className="h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold gap-1.5"
                          >
                            <FilePlus2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{t.draftPoButton}</span>
                          </Button>
                        ) : (
                          <div className="relative group inline-block" title={disabledTooltip}>
                            <Button
                              type="button"
                              size="sm"
                              disabled
                              className="h-9 px-3 rounded-xl bg-indigo-600 opacity-50 cursor-not-allowed text-white text-xs font-bold gap-1.5"
                            >
                              <FilePlus2 className="w-3.5 h-3.5 shrink-0" />
                              <span>{t.draftPoButton}</span>
                            </Button>
                            {disabledTooltip && (
                              <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                                {disabledTooltip}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
        <Card className="inv-dashboard-card">
          <CardHeader>
            <CardTitle>Inventory Levels vs Reorder Points</CardTitle>
            <CardDescription>Current stock compared to calculated reorder levels</CardDescription>
          </CardHeader>
          <CardContent className="h-[350px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={reorderPredictions}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                <XAxis dataKey="itemName" axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12 }} />
                <Tooltip
                  cursor={{ fill: '#F3F4F6' }}
                  contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                />
                <Legend />
                <Bar name="Current Stock" dataKey="currentStock" fill="#1475f8" radius={[4, 4, 0, 0]} />
                <Bar name="Reorder Level" dataKey="reorderLevel" fill="#8859ee" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
