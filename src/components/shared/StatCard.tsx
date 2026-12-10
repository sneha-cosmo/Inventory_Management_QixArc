import React from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function StatCard({
  title,
  value,
  subtitle,
  trend,
  icon,
  appearance = 'default'
}: {
  title: string;
  value: string;
  subtitle?: string;
  trend?: 'up' | 'down';
  icon: React.ReactNode;
  appearance?: 'default' | 'dashboard';
}) {
  const dashboard = appearance === 'dashboard';
  return (
    <Card className={dashboard ? 'inv-stat-card' : 'shadow-sm border-gray-200 overflow-hidden relative'}>
      <div className={dashboard ? 'inv-stat-icon' : 'absolute top-0 right-0 p-4 opacity-10'}>
        {icon}
      </div>
      <CardHeader className={dashboard ? 'inv-stat-heading' : 'pb-2'}>
        <CardDescription className={dashboard ? 'inv-stat-label' : 'text-[10px] font-bold uppercase tracking-wider text-gray-500'}>{title}</CardDescription>
        <CardTitle className={dashboard ? 'inv-stat-value' : 'text-2xl font-bold'}>{value}</CardTitle>
      </CardHeader>
      {(!dashboard || subtitle) && (
        <CardContent className={dashboard ? 'inv-stat-note' : undefined}>
          {subtitle && (
            <div className="flex items-center gap-1">
              <span className={`text-xs font-medium ${trend === 'up' ? 'text-green-600' : trend === 'down' ? 'text-red-600' : 'text-gray-500'}`}>
                {subtitle}
              </span>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
