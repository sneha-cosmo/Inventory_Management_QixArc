import React from 'react';
import FinancialReportsPage from '../components/FinancialReportsPage';

export default function AnalyticsPage(props: React.ComponentProps<typeof FinancialReportsPage>) {
  return <FinancialReportsPage {...props} />;
}
