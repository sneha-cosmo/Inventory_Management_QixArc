import { useEffect, useMemo, useState } from 'react';
import { CheckCheck, ClipboardList, ShieldAlert, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  detectRiskAlerts, riskCategories,
  type RiskAlert, type RiskCategory, type RiskInput, type RiskReviewStatus, type RiskSeverity
} from '../rules/riskInbox';
import { canReviewRiskInbox, canViewRiskInbox } from '../rules/riskInboxAccess';
import { indexedDbRiskReviews, saveRiskReview, type RiskReview, type RiskReviewStorage } from '../persistence/riskInboxReviews';
import type { Staff } from '../types';

interface RiskInboxProps extends RiskInput {
  currentUser: Staff;
  reviewStorage?: RiskReviewStorage;
}

const severityLabels = { high: 'High', medium: 'Medium', low: 'Low' } as const;
const statusLabels = { open: 'Open', reviewed: 'Reviewed', dismissed: 'Dismissed' } as const;
const severityClasses = {
  high: 'border-rose-200 bg-rose-50 text-rose-800',
  medium: 'border-amber-200 bg-amber-50 text-amber-900',
  low: 'border-sky-200 bg-sky-50 text-sky-800'
};
const filterClass = 'h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600';
const pageSize = 25;

function RiskAlertCard({ alert, review, canReview, busy, onSave }: {
  alert: RiskAlert;
  review?: RiskReview;
  canReview: boolean;
  busy: boolean;
  onSave: (alertId: string, status: RiskReviewStatus) => void;
}) {
  const status = review?.status ?? 'open';
  return (
    <article className="min-w-0">
      <Card className="h-full min-w-0 bg-white">
        <CardHeader className="gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={severityClasses[alert.severity]}>{severityLabels[alert.severity]}</Badge>
            <Badge variant="secondary">{statusLabels[status]}</Badge>
          </div>
          <h3 className="break-words text-base font-semibold text-slate-950">{riskCategories[alert.category]}</h3>
          <CardDescription className="break-words">{alert.subject}</CardDescription>
        </CardHeader>
        <CardContent className="flex grow flex-col gap-4">
          <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-2">
            <div className="min-w-0 sm:col-span-2">
              <dt className="font-medium text-slate-700">Related records</dt>
              <dd className="break-words text-slate-900">{alert.references.join(', ')}</dd>
            </div>
            <div className="min-w-0">
              <dt className="font-medium text-slate-700">Alert date</dt>
              <dd className="text-slate-900"><time dateTime={alert.date}>{alert.date}</time></dd>
            </div>
            {alert.operator && (
              <div className="min-w-0">
                <dt className="font-medium text-slate-700">Recorded by</dt>
                <dd className="break-words text-slate-900">{alert.operator}</dd>
              </div>
            )}
            <div className="min-w-0 rounded-lg bg-slate-50 p-3">
              <dt className="font-semibold text-slate-700">Observed</dt>
              <dd className="mt-1 break-words text-slate-950">{alert.observed}</dd>
            </div>
            <div className="min-w-0 rounded-lg bg-indigo-50 p-3">
              <dt className="font-semibold text-indigo-900">Comparison or rule</dt>
              <dd className="mt-1 break-words text-slate-950">{alert.comparison}</dd>
            </div>
          </dl>
          <p className="text-sm text-slate-700">{alert.explanation}</p>
          <div className="mt-auto flex flex-wrap items-center gap-2">
            {canReview && (status === 'open' ? (
              <>
                <Button type="button" size="lg" disabled={busy} onClick={() => onSave(alert.id, 'reviewed')}>
                  <CheckCheck aria-hidden="true" /> Mark reviewed
                </Button>
                <Button type="button" size="lg" variant="outline" disabled={busy} onClick={() => onSave(alert.id, 'dismissed')}>
                  Dismiss
                </Button>
              </>
            ) : (
              <Button type="button" size="lg" variant="outline" disabled={busy} onClick={() => onSave(alert.id, 'open')}>
                Reopen
              </Button>
            ))}
            {review && (
              <p className="min-w-0 break-words text-xs text-slate-600">{review.reviewerName} · {review.reviewedAt}</p>
            )}
          </div>
        </CardContent>
      </Card>
    </article>
  );
}

export default function RiskInboxPage(props: RiskInboxProps) {
  if (!canViewRiskInbox(props.currentUser)) {
    return (
      <Card>
        <CardContent>
          <p className="font-semibold">Risk Inbox requires report and financial viewing permissions.</p>
        </CardContent>
      </Card>
    );
  }
  return <RiskInboxContent {...props} />;
}

function RiskInboxContent({
  currentUser, inventory, adjustments, salesOrders, purchaseOrders, invoices, auditLogs, suppliers, now,
  reviewStorage = currentUser.readOnlyWorkspace ? undefined : indexedDbRiskReviews
}: RiskInboxProps) {
  const [severity, setSeverity] = useState<RiskSeverity | 'all'>('all');
  const [category, setCategory] = useState<RiskCategory | 'all'>('all');
  const [status, setStatus] = useState<RiskReviewStatus | 'all'>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [reviews, setReviews] = useState<Map<string, RiskReview>>(() => new Map());
  const [storageState, setStorageState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [busyAlert, setBusyAlert] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const canReview = canReviewRiskInbox(currentUser);
  const invalidRange = Boolean(from && to && from > to);

  useEffect(() => {
    let current = true;
    if (!reviewStorage) {
      setStorageState('unavailable');
      return;
    }
    reviewStorage.read().then(records => {
      if (!current) return;
      setReviews(new Map(records.map(record => [record.alertId, record])));
      setStorageState('ready');
    }).catch(() => {
      if (current) setStorageState('unavailable');
    });
    return () => { current = false; };
  }, [reviewStorage]);

  const alerts = useMemo(() => detectRiskAlerts({
    inventory, adjustments, salesOrders, purchaseOrders, invoices, auditLogs, suppliers, now
  }), [inventory, adjustments, salesOrders, purchaseOrders, invoices, auditLogs, suppliers, now]);
  const totals = alerts.reduce((summary, item) => {
    summary[item.severity]++;
    return summary;
  }, { high: 0, medium: 0, low: 0 });
  const filtered = invalidRange ? [] : alerts.filter(item =>
    (severity === 'all' || item.severity === severity) &&
    (category === 'all' || item.category === category) &&
    (status === 'all' || (reviews.get(item.id)?.status ?? 'open') === status) &&
    (!from || item.date >= from) && (!to || item.date <= to)
  );

  const handleSave = async (alertId: string, next: RiskReviewStatus) => {
    if (!reviewStorage || !canReview || storageState !== 'ready' || busyAlert || !alerts.some(item => item.id === alertId)) return;
    setBusyAlert(alertId);
    setFeedback('');
    try {
      const saved = await saveRiskReview(reviewStorage, currentUser, alertId, next);
      if (!saved) return;
      setReviews(previous => new Map(previous).set(alertId, saved));
      setFeedback(`Alert ${next === 'open' ? 'reopened' : next}.`);
    } catch {
      setFeedback('Could not save the review. Try again.');
    } finally {
      setBusyAlert(null);
    }
  };

  const summaryCards = [
    { label: 'Flagged activities', count: alerts.length, style: 'text-indigo-800 bg-indigo-50', Icon: ClipboardList },
    { label: 'High severity', count: totals.high, style: 'text-rose-800 bg-rose-50', Icon: ShieldAlert },
    { label: 'Medium severity', count: totals.medium, style: 'text-amber-900 bg-amber-50', Icon: TriangleAlert },
    { label: 'Low severity', count: totals.low, style: 'text-sky-800 bg-sky-50', Icon: ShieldAlert }
  ];

  return (
    <section className="min-w-0 space-y-5" aria-label="Risk Inbox evidence and review">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Risk Inbox totals">
        {summaryCards.map(({ label, count, style, Icon }) => (
          <Card key={label} className="min-w-0 bg-white">
            <CardContent className="flex min-w-0 flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
              <span className={`shrink-0 rounded-xl p-2 ${style}`}><Icon className="size-5" aria-hidden="true" /></span>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-700">{label}</p>
                <p className="text-2xl font-bold tabular-nums text-slate-950">{count}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="bg-white">
        <CardHeader>
          <h2 className="text-base font-semibold text-slate-950">Filter flagged activities</h2>
          <CardDescription>Rule matches are leads to review. Price comparisons need enough recorded history for the same item.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <label className="space-y-1 text-sm font-medium">
              <span>Severity</span>
              <select className={filterClass} value={severity} onChange={event => { setSeverity(event.target.value as typeof severity); setLimit(pageSize); }}>
                <option value="all">All severities</option>
                {Object.entries(severityLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              <span>Detection category</span>
              <select className={filterClass} value={category} onChange={event => { setCategory(event.target.value as typeof category); setLimit(pageSize); }}>
                <option value="all">All categories</option>
                {Object.entries(riskCategories).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              <span>Review status</span>
              <select className={filterClass} value={status} disabled={storageState !== 'ready'} onChange={event => { setStatus(event.target.value as typeof status); setLimit(pageSize); }}>
                <option value="all">All statuses</option>
                {Object.entries(statusLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              <span>From date</span>
              <Input className="h-10 min-w-0" type="date" value={from} max={to || undefined} aria-invalid={invalidRange || undefined}
                onChange={event => { setFrom(event.target.value); setLimit(pageSize); }} />
            </label>
            <label className="space-y-1 text-sm font-medium">
              <span>To date</span>
              <Input className="h-10 min-w-0" type="date" value={to} min={from || undefined} aria-invalid={invalidRange || undefined}
                onChange={event => { setTo(event.target.value); setLimit(pageSize); }} />
            </label>
          </div>
          {invalidRange && <p role="alert" className="text-sm text-rose-800">Choose an end date on or after the start date.</p>}
          {storageState === 'unavailable' && <p role="alert" className="text-sm text-amber-900">Saved review status is unavailable in this browser. Alerts are still visible.</p>}
          {feedback && <p role="status" className="text-sm text-slate-700">{feedback}</p>}
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-950">Flagged activities</h2>
        <p className="text-sm text-slate-600">{Math.min(limit, filtered.length)} of {filtered.length}</p>
      </div>
      {filtered.length ? (
        <div className="grid min-w-0 grid-cols-1 gap-4 2xl:grid-cols-2">
          {filtered.slice(0, limit).map(item => (
            <RiskAlertCard key={item.id} alert={item} review={reviews.get(item.id)} busy={busyAlert !== null}
              canReview={canReview && storageState === 'ready'} onSave={handleSave} />
          ))}
        </div>
      ) : !invalidRange && (
        <Card>
          <CardContent>
            <p className="font-semibold text-slate-950">
              {alerts.length ? 'No activities match these filters.' : 'No activities meet the current detection rules.'}
            </p>
            {!alerts.length && <p className="mt-1 text-sm text-slate-600">Records without enough comparison history are omitted from historical checks.</p>}
          </CardContent>
        </Card>
      )}
      {filtered.length > limit && (
        <Button variant="outline" type="button" size="lg" onClick={() => setLimit(previous => previous + pageSize)}>
          Show more alerts
        </Button>
      )}
    </section>
  );
}
