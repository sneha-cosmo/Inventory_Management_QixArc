import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Calendar,
  DollarSign,
  Factory,
  Info,
  Percent,
  Receipt,
  TrendingUp
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Language, LOCALES } from '../../locales';
import { AnalyticsPeriod, formatCurrency, PnlMetrics } from './types';

interface AnalyticsHeaderProps {
  period: AnalyticsPeriod;
  onPeriodChange: (period: AnalyticsPeriod) => void;
  showPeriodFilter: boolean;
  pnlMetrics: PnlMetrics;
  salesOrderCount: number;
  language: Language;
}

export const AnalyticsHeader = React.memo(function AnalyticsHeader({
  period,
  onPeriodChange,
  showPeriodFilter,
  pnlMetrics,
  salesOrderCount,
  language
}: AnalyticsHeaderProps) {
  const t = LOCALES[language];
  const [infoPinned, setInfoPinned] = useState(false);
  const [infoHovered, setInfoHovered] = useState(false);
  const popoverContainerRef = useRef<HTMLDivElement | null>(null);
  const tooltipId = useId();
  const isInfoVisible = infoPinned || infoHovered;

  useEffect(() => {
    if (!infoPinned) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        popoverContainerRef.current &&
        !popoverContainerRef.current.contains(event.target as Node)
      ) {
        setInfoPinned(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setInfoPinned(false);
        setInfoHovered(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [infoPinned]);

  const periodOptions: Array<{ value: AnalyticsPeriod; label: string }> = [
    { value: 'all', label: t['analytics.period.all'] },
    { value: 'last30', label: t['analytics.period.last30'] },
    { value: 'q1', label: t['analytics.period.q1'] },
    { value: 'ytd', label: t['analytics.period.ytd'] }
  ];

  return (
    <div className="space-y-5">
      {/* Shared Title + Info Popover + Accounting Period Filter Strip */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center min-h-[68px] bg-white border border-gray-200 rounded-3xl p-4 gap-4 shadow-sm">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-sm font-bold text-slate-800 tracking-tight">
            {t.analyticsReports}
          </h3>
          <div
            ref={popoverContainerRef}
            className="relative inline-flex items-center"
            onMouseEnter={() => setInfoHovered(true)}
            onMouseLeave={() => setInfoHovered(false)}
          >
            <button
              type="button"
              aria-label={t['analytics.infoButtonLabel']}
              aria-expanded={isInfoVisible}
              aria-describedby={isInfoVisible ? tooltipId : undefined}
              onClick={() => setInfoPinned(prev => !prev)}
              onFocus={() => setInfoHovered(true)}
              onBlur={() => setInfoHovered(false)}
              className="p-1.5 rounded-full text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition cursor-pointer focus-visible:outline-2 focus-visible:outline-indigo-500"
            >
              <Info className="w-4 h-4" />
            </button>

            {isInfoVisible && (
              <div
                id={tooltipId}
                role="tooltip"
                className="absolute left-0 top-full mt-2 z-30 w-72 sm:w-96 max-w-[calc(100vw-3rem)] bg-white border border-gray-200 rounded-2xl p-3.5 shadow-lg text-xs text-slate-700 leading-relaxed"
              >
                <span className="font-bold text-slate-900">{t['analytics.bannerTitle']}</span>{' '}
                {t['analytics.bannerBody']}
              </div>
            )}
          </div>
        </div>

        {showPeriodFilter && (
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 max-w-full">
            <div className="flex items-center gap-1.5 shrink-0">
              <Calendar className="w-4 h-4 text-indigo-600" />
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                {t['analytics.period.label']}
              </span>
            </div>
            <div className="flex flex-nowrap overflow-x-auto whitespace-nowrap bg-slate-100 p-1 rounded-2xl border border-slate-200/50 max-w-full">
              {periodOptions.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={period === opt.value}
                  onClick={() => onPeriodChange(opt.value)}
                  className={`shrink-0 whitespace-nowrap px-3 py-1 text-[11px] font-bold rounded-xl transition cursor-pointer ${
                    period === opt.value
                      ? 'bg-white text-indigo-600 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Shared Summary KPI Cards Grid (shown once above the tabs) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-2 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              {t['analytics.label.grossRevenue']}
            </span>
            <div className="p-2 bg-indigo-50 text-indigo-600 rounded-2xl">
              <Receipt size={16} />
            </div>
          </div>
          <h3 className="text-2xl font-black text-slate-800">
            {formatCurrency(pnlMetrics.grossRevenue)}
          </h3>
          <p className="text-[10px] text-slate-500 font-medium">
            Earned across {salesOrderCount} customer sales orders
          </p>
          <div className="absolute top-0 right-0 w-24 h-24 bg-indigo-50/10 pointer-events-none rounded-full blur-xl" />
        </div>

        <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-2 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              {t['analytics.label.cogs']}
            </span>
            <div className="p-2 bg-amber-50 text-amber-600 rounded-2xl">
              <Factory size={16} />
            </div>
          </div>
          <h3 className="text-2xl font-black text-slate-800">
            {formatCurrency(pnlMetrics.cogs)}
          </h3>
          <p className="text-[10px] text-slate-500 font-medium">
            {t['analytics.label.cogsHint']}
          </p>
        </div>

        <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-2 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              {t['analytics.label.grossProfitMargin']}
            </span>
            <div className="p-2 bg-emerald-50 text-emerald-600 rounded-2xl">
              <Percent size={16} />
            </div>
          </div>
          <h3 className="text-2xl font-black text-emerald-600">
            {Math.round(pnlMetrics.grossMargin * 10) / 10}%
          </h3>
          <div className="flex items-center gap-1">
            <TrendingUp size={12} className="text-emerald-500" />
            <span className="text-[10px] text-emerald-600 font-bold">
              {formatCurrency(pnlMetrics.grossProfit)} {t['analytics.label.profitOnSales']}
            </span>
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-2 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              {t['analytics.label.netProfit']}
            </span>
            <div className="p-2 bg-slate-55 bg-indigo-600 text-white rounded-2xl">
              <DollarSign size={16} />
            </div>
          </div>
          <h3
            className={`text-2xl font-black ${
              pnlMetrics.netProfit >= 0 ? 'text-indigo-600' : 'text-rose-600'
            }`}
          >
            {formatCurrency(pnlMetrics.netProfit)}
          </h3>
          <div className="flex items-center gap-1">
            <Badge className="text-[9px] font-extrabold uppercase py-0 px-2 pointer-events-none rounded-md bg-indigo-50 text-indigo-700 border-indigo-150">
              Margin {Math.round(pnlMetrics.netProfitMargin * 10) / 10}%
            </Badge>
          </div>
        </div>
      </div>
    </div>
  );
});
