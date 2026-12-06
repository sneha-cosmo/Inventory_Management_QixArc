import React from 'react';
import { LOCALES, type Language } from '../locales';
import type { ReconciliationComparison, ReconciliationIssue } from '../stock/model';
import type { ReconciliationReview, ReconciliationReviewIssue } from '../stock/reconciliationReview';

export type StockReconciliationViewState =
  | { readonly kind: 'not_run' }
  | { readonly kind: 'invalid_input'; readonly message: string }
  | { readonly kind: 'current' | 'stale'; readonly review: ReconciliationReview };

export interface StockReconciliationPreviewProps {
  readonly language: Language;
  readonly state: StockReconciliationViewState;
}

/** Presentation of trusted, ordinary-data outputs from createReconciliationReview.
 * The caller supplies the result of its last freshness check; this component neither
 * validates arbitrary JavaScript objects nor authenticates a review. No store, clock,
 * effects, data acquisition, callbacks, calculations or proposal generation.
 * Every supplied record/finding is rendered. Native details only collapse raw text;
 * their complete contents remain in the document, without slicing or output limits. */
export function StockReconciliationPreview({ language, state }: StockReconciliationPreviewProps) {
  const labels = LOCALES[language];
  type Label = Extract<keyof typeof labels, `stockReview.${string}`>;
  const t = (key: Label) => labels[key];
  const unknown = t('stockReview.unknown');

  // JSON is used only for strings/keys. Whole-value JSON serialization would lose
  // undefined and nonfinite numbers. Approved review data has no cycles/executables.
  const rawText = (value: unknown): string => {
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (typeof value === 'string') return JSON.stringify(value);
    if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value);
    if (typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) return `[${value.map(rawText).join(', ')}]`;
    if (typeof value === 'object') return `{${Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)}: ${rawText(entry)}`).join(', ')}}`;
    return t('stockReview.unsupported');
  };
  const quantityText = (value: unknown): string => {
    if (value === null || value === undefined) return `${unknown}${value === undefined ? ' (undefined)' : ''}`;
    if (typeof value !== 'number' || !Number.isFinite(value)) return `${t('stockReview.invalidQuantity')}: ${rawText(value)}`;
    return rawText(value);
  };
  const rawDetails = (value: unknown) => <details className="mt-2">
    <summary className="cursor-pointer font-medium">{t('stockReview.rawRecord')}</summary>
    <pre className="mt-2 whitespace-pre-wrap break-all rounded bg-slate-50 p-3 text-xs">{rawText(value)}</pre>
  </details>;
  const issueList = (title: string, issues: readonly (ReconciliationIssue | ReconciliationReviewIssue)[], section: string) =>
    <section aria-label={title} data-review-section={section} className="space-y-2">
      <h3 className="font-semibold">{title} ({issues.length})</h3>
      {!issues.length ? <p>{t('stockReview.noFindings')}</p> : <ol className="space-y-3">
        {issues.map((issue, index) => {
          const key = `stockReview.issue.${issue.code}`;
          const translated = Object.hasOwn(labels, key) ? labels[key as Label] : t('stockReview.finding');
          return <li key={index} data-review-finding className="rounded border border-slate-200 p-3">
            <p className="font-medium">{translated} · <code>{issue.code}</code></p>
            <p>{t('stockReview.item')}: <code>{rawText(issue.itemId)}</code> · {t('stockReview.warehouse')}: <code>{rawText(issue.warehouseId)}</code></p>
            {'sourceIndex' in issue && <p>{t('stockReview.evidenceKind')}: {rawText(issue.evidenceKind)} · {t('stockReview.sourceIndex')}: {rawText(issue.sourceIndex)} · {t('stockReview.proposalIndex')}: {rawText(issue.proposalIndex)}</p>}
            <p className="text-xs font-medium">{t('stockReview.originalExplanation')}</p>
            <p data-original-explanation className="whitespace-pre-wrap break-words">{issue.explanation}</p>
          </li>;
        })}
      </ol>}
    </section>;

  const statusLabels = {
    not_run: t('stockReview.notRun'), current: t('stockReview.current'),
    stale: t('stockReview.stale'), invalid_input: t('stockReview.invalidInput')
  };
  const review = state.kind === 'current' || state.kind === 'stale' ? state.review : null;
  const unit = (itemId: string): string => {
    const records = review?.source.items.filter(item => item.id === itemId) ?? [];
    return records.length === 1 && typeof records[0].unit === 'string' && records[0].unit.trim()
      ? rawText(records[0].unit) : unknown;
  };
  const comparisons = (title: string, rows: readonly ReconciliationComparison[], section: string) =>
    <section aria-label={title} data-review-section={section} className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="mb-2 text-left font-semibold">{title} ({rows.length})</caption>
        <thead><tr>{(['item', 'warehouse', 'unit', 'itemQuantity', 'warehouseQuantity', 'batchQuantity', 'unbatchedQuantity'] as const).map(key =>
          <th key={key} scope="col" className="border-b p-2">{t(`stockReview.${key}`)}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index} data-review-comparison>
          <th scope="row" className="border-b p-2 font-normal"><code>{rawText(row.itemId)}</code></th>
          <td className="border-b p-2">{row.warehouseId === null ? t('stockReview.allWarehouses') : rawText(row.warehouseId)}</td>
          <td className="border-b p-2">{unit(row.itemId)}</td>
          {[row.itemQuantity, row.warehouseQuantity, row.batchQuantity, row.unbatchedQuantity].map((value, i) =>
            <td key={i} className="border-b p-2">{quantityText(value)}</td>)}
        </tr>)}</tbody>
      </table>
      {!rows.length && <p>{t('stockReview.noComparisons')}</p>}
    </section>;
  const records = (title: string, rows: readonly unknown[], section: string) =>
    <section aria-label={title} data-review-section={section}>
      <h3 className="font-semibold">{title} ({rows.length})</h3>
      {!rows.length ? <p>{t('stockReview.noRecords')}</p> : <ol className="space-y-2">
        {rows.map((row, index) => <li key={index} data-review-record className="rounded border border-slate-200 p-3">
          <p>{t('stockReview.sourceIndex')}: {index}</p>{rawDetails(row)}
        </li>)}
      </ol>}
    </section>;

  return <section lang={language} aria-label={t('stockReview.title')} data-review-state={state.kind} className="space-y-6 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
    <header className="space-y-2">
      <h2 className="text-lg font-bold">{t('stockReview.title')}</h2>
      <p className="font-semibold">{t('stockReview.previewOnly')}</p>
      <p>{t('stockReview.notReady')}</p>
      <div role={state.kind === 'stale' || state.kind === 'invalid_input' ? 'alert' : 'status'}
        className={`rounded border p-3 font-semibold ${state.kind === 'stale' || state.kind === 'invalid_input' ? 'border-amber-500 bg-amber-50' : 'border-slate-300 bg-slate-50'}`}>
        {statusLabels[state.kind]}
        {state.kind === 'stale' && <p>{t('stockReview.staleWarning')}</p>}
        {state.kind === 'invalid_input' && <p className="whitespace-pre-wrap break-words">{state.message}</p>}
      </div>
      <p>{t('stockReview.freshnessLimit')}</p>
    </header>
    {review && <>
      <section aria-label={t('stockReview.source')} className="space-y-2">
        <h3 className="font-semibold">{t('stockReview.source')}</h3>
        <p>{t('stockReview.workspace')}: <code>{rawText(review.corePreview.workspaceId)}</code> · {t('stockReview.revision')}: {review.corePreview.sourceRevision}</p>
        <p>{t('stockReview.quantityLimit')}</p>
        <p>{t('stockReview.originalLimit')}</p>
        <p>{t('stockReview.policy')}: {review.policyManifest === null ? t('stockReview.missingPolicy') : t('stockReview.suppliedPolicy')}</p>
        {review.policyManifest !== null && rawDetails(review.policyManifest)}
      </section>
      {comparisons(t('stockReview.recordedComparisons'), review.corePreview.comparisons, 'comparisons')}
      {records(t('stockReview.items'), review.source.items, 'items')}
      {records(t('stockReview.warehouses'), review.source.warehouses, 'warehouses')}
      {records(t('stockReview.balances'), review.source.stockLevels, 'balances')}
      {records(t('stockReview.batches'), review.source.batches, 'batches')}
      {issueList(t('stockReview.coreFindings'), review.corePreview.issues, 'core-findings')}
      {issueList(t('stockReview.supplementalFindings'), review.issues, 'supplemental-findings')}
      {issueList(t('stockReview.workspaceFindings'), review.unresolvedWorkspaceIssues, 'workspace-findings')}
      {issueList(t('stockReview.coreWorkspaceFindings'), review.corePreview.unresolvedWorkspaceIssues, 'core-workspace-findings')}
      <section aria-label={t('stockReview.unresolvedItems')}>
        <h3 className="font-semibold">{t('stockReview.unresolvedItems')} ({review.unresolvedItemIds.length})</h3>
        <pre className="whitespace-pre-wrap break-all">{rawText(review.unresolvedItemIds)}</pre>
        <p>{t('stockReview.coreIdentifiers')}</p>
        <pre className="whitespace-pre-wrap break-all">{rawText(review.corePreview.unresolvedItemIds)}</pre>
      </section>
      <section aria-label={t('stockReview.evidence')} data-review-section="evidence" className="space-y-3">
        <h3 className="font-semibold">{t('stockReview.evidence')} ({review.evidence.length})</h3>
        <p>{t('stockReview.evidenceLimit')}</p>
        {!review.evidence.length && <p>{t('stockReview.noRecords')}</p>}
        <ol className="space-y-4">{review.evidence.map((row, index) => <li key={index} data-review-evidence className="rounded border border-slate-200 p-3">
          <h4 className="font-semibold">{row.kind === 'transfer' ? t('stockReview.transfer') : t('stockReview.adjustment')} · {t('stockReview.sourceIndex')}: {row.sourceIndex}</h4>
          <p>{t('stockReview.recordId')}: <code>{rawText(row.recordId)}</code> · {t('stockReview.item')}: <code>{rawText(row.itemId)}</code></p>
          <p>{t('stockReview.recordedQuantity')}: {quantityText(row.recordedQuantity)} · {t('stockReview.unit')}: {row.itemId === null ? unknown : unit(row.itemId)}</p>
          <p>{t('stockReview.verifiedPosition')}: {quantityText(row.verifiedPositionQuantity)}</p>
          {rawDetails(row.raw)}
          {issueList(t('stockReview.evidenceFindings'), row.issues, 'evidence-findings')}
        </li>)}</ol>
      </section>
      <section aria-label={t('stockReview.proposals')} data-review-section="proposals" className="space-y-3">
        <h3 className="font-semibold">{t('stockReview.proposals')} ({review.requestedProposals.length})</h3>
        <p className="font-semibold">{t('stockReview.proposalOnly')}</p>
        <p>{t('stockReview.assessment')}: {t(`stockReview.${review.proposalAssessment}`)}</p>
        <p>{t('stockReview.proposalLimit')}</p>
        {!review.requestedProposals.length && <p>{t('stockReview.noProposals')}</p>}
        <ol className="space-y-3">{review.requestedProposals.map((proposal, index) => {
          const assessed = review.corePreview.proposedCorrections[index];
          return <li key={index} data-review-proposal className="rounded border border-slate-200 p-3">
            <h4 className="font-semibold">{t('stockReview.proposal')} {index + 1} — {t('stockReview.notApplied')}</h4>
            <p>{t('stockReview.target')}: {rawText(proposal.target)} · {t('stockReview.item')}: {rawText(proposal.itemId)} · {t('stockReview.warehouse')}: {rawText(proposal.warehouseId)} · {t('stockReview.batch')}: {rawText(proposal.batchId)}</p>
            <p>{t('stockReview.unit')}: {unit(proposal.itemId)}</p>
            <dl className="grid gap-1 sm:grid-cols-3">
              <div><dt>{t('stockReview.before')}</dt><dd>{quantityText(assessed?.currentQuantity ?? null)}</dd></div>
              <div><dt>{t('stockReview.proposedQuantity')}</dt><dd>{quantityText(proposal.proposedQuantity)}</dd></div>
              <div><dt>{t('stockReview.proposedDelta')}</dt><dd>{quantityText(assessed?.delta ?? null)}</dd></div>
            </dl>
            {!assessed && <p>{t('stockReview.notAssessed')}</p>}
            <p>{t('stockReview.reason')}:</p><p className="whitespace-pre-wrap break-words">{proposal.reason}</p>
            {rawDetails(proposal)}
          </li>;
        })}</ol>
      </section>
      {comparisons(t('stockReview.hypotheticalComparisons'), review.corePreview.proposedComparisons, 'hypothetical-comparisons')}
      {issueList(t('stockReview.proposalFindings'), review.corePreview.proposalIssues, 'proposal-findings')}
      <section aria-label={t('stockReview.coverage')}>
        <h3 className="font-semibold">{t('stockReview.coverage')}</h3>
        <p>{t('stockReview.assessed')}</p><ul>{review.corePreview.coverage.assessed.map((value, i) => <li key={i}><code>{value}</code></li>)}</ul>
        <p>{t('stockReview.notAssessed')}</p><ul>{review.corePreview.coverage.notAssessed.map((value, i) => <li key={i}><code>{value}</code></li>)}</ul>
      </section>
    </>}
  </section>;
}
