import React from 'react';

interface PanelSkeletonProps {
  variant?: 'valuation' | 'variance' | 'forecast' | 'cash_flow';
}

export function PanelSkeleton({ variant = 'forecast' }: PanelSkeletonProps) {
  return (
    <div
      className="space-y-6 motion-safe:animate-pulse"
      role="status"
      aria-busy="true"
      aria-label="Loading report section"
    >
      {/* Top summary/KPI card row matching existing rounded-3xl card shapes */}
      {variant === 'valuation' || variant === 'variance' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {[0, 1, 2, 3].map(idx => (
            <div
              key={idx}
              className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-3"
            >
              <div className="h-2.5 w-24 rounded-full bg-slate-200" />
              <div className="h-7 w-32 rounded-xl bg-slate-200" />
              <div className="h-2.5 w-28 rounded-full bg-slate-100" />
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <div className="h-4 w-64 max-w-full rounded-lg bg-slate-200" />
              <div className="h-3 w-48 max-w-full rounded-lg bg-slate-100" />
            </div>
            <div className="h-8 w-28 rounded-xl bg-indigo-50 border border-indigo-100" />
          </div>
          {variant === 'cash_flow' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              {[0, 1, 2].map(idx => (
                <div
                  key={idx}
                  className="h-20 rounded-xl border border-slate-200 bg-slate-50/70"
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main chart / table card skeleton */}
      <div className="bg-white border border-gray-200 rounded-3xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-gray-100">
          <div className="space-y-2">
            <div className="h-3.5 w-44 rounded-lg bg-slate-200" />
            <div className="h-2.5 w-60 max-w-full rounded-lg bg-slate-100" />
          </div>
          <div className="h-7 w-24 rounded-xl bg-slate-100" />
        </div>

        <div className="h-56 w-full rounded-2xl bg-slate-50 border border-slate-100" />

        <div className="space-y-2.5 pt-2">
          {[0, 1, 2, 3].map(row => (
            <div key={row} className="grid grid-cols-4 gap-4 py-1.5 border-b border-slate-100 last:border-0">
              <div className="h-3 rounded bg-slate-200/80" />
              <div className="h-3 rounded bg-slate-100" />
              <div className="h-3 rounded bg-slate-100" />
              <div className="h-3 rounded bg-slate-200/80" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
