import React, { useId, useState } from 'react';
import type { Language } from '../locales';
import type { BackupSnapshot } from '../persistence/snapshot';
import {
  immutableCopy, manifestFingerprint, requireStock, validId,
  type ProposedStockCorrection, type ReconciliationSource, type StockItem, type StockPolicyManifest
} from '../stock/model';
import {
  createReconciliationReview, isReconciliationReviewStale,
  type ReconciliationEvidence, type ReconciliationReview
} from '../stock/reconciliationReview';
import { StockReconciliationPreview, type StockReconciliationViewState } from './StockReconciliationPreview';

const LABELS = {
  en: {
    title: 'Review current stock records', run: 'Run read-only review', refresh: 'Refresh read-only review',
    scope: 'This session uses the snapshot already supplied by DataBackup. No quantity policy is supplied and no proposals are generated.',
    inputScope: 'This session uses caller-entered temporary inputs for hypothetical review only. They are not verified policy provenance or physical stock facts.',
    session: 'Temporary review session',
    limits: 'No stock changes or approvals. Freshness compares the supplied in-memory snapshot, not raw storage or other browser tabs.',
    previous: 'Previous successful review — retained as stale results only'
  },
  ta: {
    title: 'தற்போதைய சரக்குப் பதிவுகளை ஆய்வு செய்யவும்', run: 'மாற்றமில்லா ஆய்வை இயக்கவும்', refresh: 'மாற்றமில்லா ஆய்வைப் புதுப்பிக்கவும்',
    scope: 'DataBackup ஏற்கனவே வழங்கிய தரவுப் பிரதியை இந்த அமர்வு பயன்படுத்துகிறது. அளவுக் கொள்கை வழங்கப்படவில்லை; முன்மொழிவுகள் உருவாக்கப்படாது.',
    inputScope: 'இந்த அமர்வு பயனர் உள்ளிட்ட தற்காலிக உள்ளீடுகளை கற்பனையான ஆய்வுக்கு மட்டுமே பயன்படுத்துகிறது. அவை சரிபார்க்கப்பட்ட கொள்கை ஆதாரமோ உண்மையான சரக்கு அளவுகளோ அல்ல.',
    session: 'தற்காலிக ஆய்வு அமர்வு',
    limits: 'சரக்கு மாற்றங்களோ ஒப்புதல்களோ இல்லை. புதுப்பிப்பு நிலை வழங்கப்பட்ட நினைவகத் தரவுப் பிரதியை மட்டுமே ஒப்பிடுகிறது; நேரடி சேமிப்பையோ பிற உலாவித் தாவல்களையோ அல்ல.',
    previous: 'முந்தைய வெற்றிகரமான ஆய்வு — பழைய முடிவுகளாக மட்டுமே தக்கவைக்கப்பட்டுள்ளது'
  }
} as const;

export interface ReconciliationSession {
  readonly workspaceId: string;
  readonly lastSuccessfulReview: ReconciliationReview | null;
  readonly refreshError: string | null;
  readonly draft: ReconciliationDraft;
  readonly draftEdited: boolean;
}

/** Text is retained independently from the engine's typed numbers. These are UI
 * drafts, not additions to the stock policy/proposal contracts or backup data. */
export interface PolicyItemDraft {
  readonly id: string;
  readonly unit: string;
  readonly kind: StockItem['quantityPolicy']['kind'] | '';
  readonly decimalPlaces: string;
}
export interface NullableIdentifierDraft {
  readonly text: string;
  readonly isNull: boolean;
}
export interface ProposalDraft {
  readonly target: ProposedStockCorrection['target'] | '';
  readonly itemId: string;
  readonly warehouseId: NullableIdentifierDraft;
  readonly batchId: NullableIdentifierDraft;
  readonly proposedQuantity: string;
  readonly reason: string;
}
export interface ReconciliationDraft {
  readonly policyEnabled: boolean;
  readonly ledgerId: string;
  readonly version: string;
  readonly items: readonly PolicyItemDraft[];
  readonly proposals: readonly ProposalDraft[];
}

/** Compare decimal values without expanding exponent-sized strings or rounding.
 * Only representation is checked here. Quantity policy/range checks belong to
 * the frozen engine. Explicit NaN/infinity tokens remain numbers for its checks. */
function draftNumber(text: string, field: string): number {
  if (text === 'NaN') return NaN;
  if (text === 'Infinity' || text === '+Infinity') return Infinity;
  if (text === '-Infinity') return -Infinity;
  const decimal = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/;
  const canonical = (value: string): string => {
    const match = decimal.exec(value);
    requireStock(match, 'invalid_draft_number', `${field}: enter an explicit decimal number; blank or malformed text is not zero.`);
    const fraction = match[3] ?? match[4] ?? '';
    const digits = ((match[2] ?? '') + fraction).replace(/^0+/, '');
    if (!digits) return match[1] === '-' ? '-0' : '0';
    const significant = digits.replace(/0+$/, '');
    const exponent = BigInt(match[5] ?? '0') - BigInt(fraction.length) + BigInt(digits.length - significant.length);
    return `${match[1] === '-' ? '-' : ''}${significant}e${exponent}`;
  };
  const original = canonical(text);
  const number = Number(text);
  requireStock(Number.isFinite(number) && original === canonical(Object.is(number, -0) ? '-0' : String(number)),
    'draft_precision_loss', `${field}: conversion would change the entered decimal value; the original text is retained.`);
  return number;
}

function requiredDraftText(text: string, field: string): string {
  requireStock(text.trim().length > 0, 'incomplete_draft', `${field}: a value is missing; the complete draft remains unsubmitted.`);
  return text; // Check presence only: never trim IDs/reasons or infer nullable fields.
}

/** All-or-nothing adapter. A thrown error never returns a partial proposal array.
 * Caller data is ordinary UI state. Stock semantics are delegated, not repaired. */
export function parseReconciliationDraft(draft: ReconciliationDraft): {
  policyManifest: StockPolicyManifest | null; proposals: readonly ProposedStockCorrection[];
} {
  let policyManifest: StockPolicyManifest | null = null;
  if (draft.policyEnabled) {
    policyManifest = {
      schemaVersion: 1,
      ledgerId: requiredDraftText(draft.ledgerId, 'Policy ledgerId'),
      version: draftNumber(draft.version, 'Policy version'),
      items: draft.items.map((item, index) => {
        const field = `Policy items[${index}]`;
        requireStock(item.kind !== '', 'incomplete_draft', `${field}.kind: explicitly select a quantity kind.`);
        return { id: requiredDraftText(item.id, `${field}.id`), unit: requiredDraftText(item.unit, `${field}.unit`),
          quantityPolicy: { kind: item.kind, decimalPlaces: draftNumber(item.decimalPlaces, `${field}.decimalPlaces`) } };
      })
    };
    // Validate the exact manifest, without using the factory's default version or
    // returning its sorted copy. No provenance or unit conversion is invented.
    manifestFingerprint(policyManifest);
  }
  const proposals = draft.proposals.map((proposal, index): ProposedStockCorrection => {
    const field = `Proposals[${index}]`;
    requireStock(proposal.target !== '', 'incomplete_draft', `${field}.target: explicitly select a target.`);
    return { target: proposal.target, itemId: requiredDraftText(proposal.itemId, `${field}.itemId`),
      warehouseId: proposal.warehouseId.isNull ? null : requiredDraftText(proposal.warehouseId.text, `${field}.warehouseId`),
      batchId: proposal.batchId.isNull ? null : requiredDraftText(proposal.batchId.text, `${field}.batchId`),
      proposedQuantity: draftNumber(proposal.proposedQuantity, `${field}.proposedQuantity`),
      reason: requiredDraftText(proposal.reason, `${field}.reason`) };
  });
  return immutableCopy({ policyManifest, proposals });
}

/** Every explicit edit invalidates the previous result, even if an edit is undone
 * or changes only decimal spelling. Only a successful Run/Refresh clears it. */
export function editReconciliationDraft(session: ReconciliationSession, draft: ReconciliationDraft): ReconciliationSession {
  return Object.freeze({ ...session, draft: immutableCopy(draft), draftEdited: true });
}

/** Select records without normalization, default quantities or JSON serialization.
 * Input is the existing application-owned snapshot, not an untrusted object API.
 * No snapshot-accessor/storage calls: createdAt, backup localStorage and unrelated collections
 * are deliberately excluded. The frozen engine validates and detaches selected data. */
export function mapReconciliationSnapshot(snapshot: BackupSnapshot, workspaceId: string): {
  source: ReconciliationSource; evidence: ReconciliationEvidence;
} {
  requireStock(snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) &&
    snapshot.data && typeof snapshot.data === 'object' && !Array.isArray(snapshot.data),
  'invalid_snapshot', 'A current snapshot with a data record is required for review.');
  return {
    source: { workspaceId, revision: snapshot.revision, items: snapshot.data.inventory,
      warehouses: snapshot.data.warehouses, stockLevels: snapshot.data.stockLevels, batches: snapshot.data.batches },
    evidence: { transfers: snapshot.data.transfers, adjustments: snapshot.data.adjustments }
  };
}

export function createReconciliationSession(workspaceId: string): ReconciliationSession {
  requireStock(validId(workspaceId), 'invalid_review_session', 'A temporary review session identifier is required.');
  return Object.freeze({ workspaceId, lastSuccessfulReview: null, refreshError: null, draftEdited: false,
    draft: immutableCopy({ policyEnabled: false, ledgerId: '', version: '', items: [], proposals: [] }) });
}

function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The supplied snapshot could not be reviewed.';
}

/** Called only by an explicit Run/Refresh action. Failure retains all draft text
 * and the last success. Null policy and no proposals remain the initial inputs. */
export function runReconciliationSession(session: ReconciliationSession, snapshot: BackupSnapshot): ReconciliationSession {
  try {
    const { source, evidence } = mapReconciliationSnapshot(snapshot, session.workspaceId);
    const { policyManifest, proposals } = parseReconciliationDraft(session.draft);
    const review = createReconciliationReview(source, policyManifest, evidence, proposals);
    return Object.freeze({ ...session, lastSuccessfulReview: review, refreshError: null, draftEdited: false });
  } catch (error) {
    return Object.freeze({ ...session, refreshError: failureMessage(error) });
  }
}

/** Checking freshness never generates or replaces a review. It compares content as
 * well as revision, so unsaved same-revision changes are visible on the next render.
 * A failed explicit refresh stays invalid until another explicit refresh succeeds. */
export function getReconciliationViewState(session: ReconciliationSession, snapshot: BackupSnapshot): StockReconciliationViewState {
  if (session.refreshError !== null) return { kind: 'invalid_input', message: session.refreshError };
  try {
    const { policyManifest, proposals } = parseReconciliationDraft(session.draft);
    if (!session.lastSuccessfulReview) return { kind: 'not_run' };
    const { source, evidence } = mapReconciliationSnapshot(snapshot, session.workspaceId);
    const stale = isReconciliationReviewStale(session.lastSuccessfulReview, source, policyManifest, evidence, proposals);
    return { kind: stale || session.draftEdited ? 'stale' : 'current', review: session.lastSuccessfulReview };
  } catch (error) {
    return { kind: 'invalid_input', message: failureMessage(error) };
  }
}

export interface StockReconciliationPanelProps {
  readonly snapshot: BackupSnapshot;
  readonly language: Language;
  /** Existing resolved currentUser.id from DataBackup; not a new auth/session token. */
  readonly userId: string;
}

/** DataBackup's existing admin gate owns access. The keyed child also resets local
 * state when the resolved user changes, even when this wrapper remains mounted.
 * Leaving the page/role gate unmounts it. No session state survives unmounting. */
export function StockReconciliationPanel({ snapshot, language, userId }: StockReconciliationPanelProps) {
  return <ReconciliationSessionPanel key={userId} snapshot={snapshot} language={language} />;
}

const INPUT_LABELS = {
  en: {
    title: 'Temporary review inputs', warning: 'Session only: inputs are discarded when you leave this view or change user. Nothing is saved to inventory or backups.',
    policy: 'Supply a temporary policy', policyFields: 'Caller-supplied policy (not independently verified)',
    ledger: 'Ledger identifier', version: 'Policy version', item: 'Item identifier', unit: 'Base unit', kind: 'Quantity kind', precision: 'Decimal places',
    choose: 'Not specified', measurable: 'Measurable', indivisible: 'Indivisible', addPolicy: 'Append item policy',
    proposals: 'Hypothetical proposals — never applied', addProposal: 'Append hypothetical proposal',
    proposal: 'Proposal', target: 'Target', itemTarget: 'Item', warehouseTarget: 'Warehouse', batchTarget: 'Batch',
    warehouse: 'Warehouse identifier', batch: 'Batch identifier', explicitNull: 'Explicitly not applicable (null)',
    quantity: 'Proposed quantity', reason: 'Reason', numberHelp: 'Enter numbers explicitly. Blank is unknown, not zero. Invalid input is retained; no partial proposal array is submitted.'
  },
  ta: {
    title: 'தற்காலிக ஆய்வு உள்ளீடுகள்', warning: 'இந்த அமர்வுக்கு மட்டும்: இந்தப் பக்கத்தை விட்டு வெளியேறும்போதோ பயனரை மாற்றும்போதோ உள்ளீடுகள் நீங்கும். சரக்கிலோ காப்புப்பிரதியிலோ எதுவும் சேமிக்கப்படாது.',
    policy: 'தற்காலிக கொள்கையை வழங்கவும்', policyFields: 'பயனர் வழங்கிய கொள்கை (தனியாகச் சரிபார்க்கப்படவில்லை)',
    ledger: 'பேரேட்டு அடையாளம்', version: 'கொள்கை பதிப்பு', item: 'பொருள் அடையாளம்', unit: 'அடிப்படை அலகு', kind: 'அளவு வகை', precision: 'தசம இடங்கள்',
    choose: 'குறிப்பிடப்படவில்லை', measurable: 'அளவிடக்கூடியது', indivisible: 'பிரிக்க முடியாதது', addPolicy: 'பொருள் கொள்கையைச் சேர்க்கவும்',
    proposals: 'கற்பனையான முன்மொழிவுகள் — செயல்படுத்தப்படாது', addProposal: 'கற்பனையான முன்மொழிவைச் சேர்க்கவும்',
    proposal: 'முன்மொழிவு', target: 'இலக்கு', itemTarget: 'பொருள்', warehouseTarget: 'கிடங்கு', batchTarget: 'தொகுதி',
    warehouse: 'கிடங்கு அடையாளம்', batch: 'தொகுதி அடையாளம்', explicitNull: 'பொருந்தாது என்று வெளிப்படையாகக் குறிப்பிடவும் (null)',
    quantity: 'முன்மொழியப்பட்ட அளவு', reason: 'காரணம்', numberHelp: 'எண்களை வெளிப்படையாக உள்ளிடவும். காலியானது தெரியாத அளவு; பூஜ்ஜியம் அல்ல. தவறான உள்ளீடு தக்கவைக்கப்படும்; முன்மொழிவுகளில் ஒரு பகுதி மட்டும் சமர்ப்பிக்கப்படாது.'
  }
} as const;

/** Controlled draft presentation only. Append/edit operations preserve array
 * indices. Nullable IDs require explicit selection; changing targets erases nothing. */
export function ReconciliationDraftEditor({ draft, language, onChange }: {
  draft: ReconciliationDraft; language: Language; onChange: (draft: ReconciliationDraft) => void;
}) {
  const t = INPUT_LABELS[language];
  const textField = (label: string, value: string, update: (text: string) => void, disabled = false) =>
    <label className="block space-y-1 text-sm"><span>{label}</span>
      <input type="text" autoComplete="off" spellCheck={false} disabled={disabled} value={value}
        className="block w-full rounded border border-slate-400 bg-white px-2 py-1 disabled:bg-slate-100"
        onChange={event => update(event.currentTarget.value)} />
    </label>;
  const policyItem = (index: number, item: PolicyItemDraft) => onChange({ ...draft,
    items: draft.items.map((previous, position) => position === index ? item : previous) });
  const proposalRow = (index: number, proposal: ProposalDraft) => onChange({ ...draft,
    proposals: draft.proposals.map((previous, position) => position === index ? proposal : previous) });
  const nullableField = (label: string, value: NullableIdentifierDraft, update: (value: NullableIdentifierDraft) => void) =>
    <div className="space-y-1">
      {textField(label, value.text, text => update({ ...value, text }), value.isNull)}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={value.isNull}
        onChange={event => update({ ...value, isNull: event.currentTarget.checked })} />{label}: {t.explicitNull}</label>
    </div>;
  return <section data-review-inputs aria-label={t.title} className="space-y-4 rounded border border-slate-300 p-3">
    <h3 className="font-semibold">{t.title}</h3><p className="text-sm">{t.warning}</p><p className="text-sm">{t.numberHelp}</p>
    <label className="flex items-center gap-2"><input type="checkbox" checked={draft.policyEnabled}
      onChange={event => onChange({ ...draft, policyEnabled: event.currentTarget.checked })} />{t.policy}</label>
    <fieldset disabled={!draft.policyEnabled} className="space-y-3 rounded border p-3">
      <legend>{t.policyFields}</legend>
      {textField(t.ledger, draft.ledgerId, ledgerId => onChange({ ...draft, ledgerId }))}
      {textField(t.version, draft.version, version => onChange({ ...draft, version }))}
      {draft.items.map((item, index) => <fieldset key={index} data-policy-index={index} className="space-y-2 rounded border p-3">
        <legend>{t.item} {index + 1}</legend>
        {textField(t.item, item.id, id => policyItem(index, { ...item, id }))}
        {textField(t.unit, item.unit, unit => policyItem(index, { ...item, unit }))}
        <label className="block">{t.kind}<select value={item.kind} className="ml-2 rounded border bg-white p-1"
          onChange={event => policyItem(index, { ...item, kind: event.currentTarget.value as PolicyItemDraft['kind'] })}>
          <option value="">{t.choose}</option><option value="measurable">{t.measurable}</option><option value="indivisible">{t.indivisible}</option>
        </select></label>
        {textField(t.precision, item.decimalPlaces, decimalPlaces => policyItem(index, { ...item, decimalPlaces }))}
      </fieldset>)}
      <button type="button" className="rounded border px-3 py-1" onClick={() => onChange({ ...draft,
        items: [...draft.items, { id: '', unit: '', kind: '', decimalPlaces: '' }] })}>{t.addPolicy}</button>
    </fieldset>
    <fieldset className="space-y-3 rounded border p-3"><legend>{t.proposals}</legend>
      {draft.proposals.map((proposal, index) => <fieldset key={index} data-proposal-index={index} className="space-y-2 rounded border p-3">
        <legend>{t.proposal} {index + 1}</legend>
        <label className="block">{t.target}<select value={proposal.target} className="ml-2 rounded border bg-white p-1"
          onChange={event => proposalRow(index, { ...proposal, target: event.currentTarget.value as ProposalDraft['target'] })}>
          <option value="">{t.choose}</option><option value="item">{t.itemTarget}</option><option value="warehouse">{t.warehouseTarget}</option><option value="batch">{t.batchTarget}</option>
        </select></label>
        {textField(t.item, proposal.itemId, itemId => proposalRow(index, { ...proposal, itemId }))}
        {nullableField(t.warehouse, proposal.warehouseId, warehouseId => proposalRow(index, { ...proposal, warehouseId }))}
        {nullableField(t.batch, proposal.batchId, batchId => proposalRow(index, { ...proposal, batchId }))}
        {textField(t.quantity, proposal.proposedQuantity, proposedQuantity => proposalRow(index, { ...proposal, proposedQuantity }))}
        {textField(t.reason, proposal.reason, reason => proposalRow(index, { ...proposal, reason }))}
      </fieldset>)}
      <button type="button" className="rounded border px-3 py-1" onClick={() => onChange({ ...draft,
        proposals: [...draft.proposals, { target: '', itemId: '', warehouseId: { text: '', isNull: false },
          batchId: { text: '', isNull: false }, proposedQuantity: '', reason: '' }] })}>{t.addProposal}</button>
    </fieldset>
  </section>;
}

function ReconciliationSessionPanel({ snapshot, language }: Omit<StockReconciliationPanelProps, 'userId'>) {
  const id = useId();
  const [session, setSession] = useState(() => createReconciliationSession(`review-session:${id}`));
  // No effect, polling, storage subscription or automatic refresh. Do not memoize
  // by revision alone: changes to supplied content also invalidate the old review.
  const state = getReconciliationViewState(session, snapshot);
  const t = LABELS[language];
  return <section aria-label={t.title} lang={language} className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/20 p-4">
    <header className="space-y-2">
      <h2 className="font-bold text-slate-900">{t.title}</h2>
      <p className="text-sm text-slate-700">{session.draft.policyEnabled || session.draft.proposals.length ? t.inputScope : t.scope}</p>
      <p className="text-sm text-slate-700">{t.limits}</p>
      <p className="text-xs text-slate-600">{t.session}: <code>{session.workspaceId}</code></p>
      <button type="button" className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => setSession(previous => runReconciliationSession(previous, snapshot))}>
        {session.lastSuccessfulReview || session.refreshError !== null ? t.refresh : t.run}
      </button>
    </header>
    <ReconciliationDraftEditor draft={session.draft} language={language}
      onChange={draft => setSession(previous => editReconciliationDraft(previous, draft))} />
    <StockReconciliationPreview language={language} state={state} />
    {state.kind === 'invalid_input' && session.lastSuccessfulReview && <details>
      <summary className="cursor-pointer font-semibold text-amber-900">{t.previous}</summary>
      <StockReconciliationPreview language={language} state={{ kind: 'stale', review: session.lastSuccessfulReview }} />
    </details>}
  </section>;
}
