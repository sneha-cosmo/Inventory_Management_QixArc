/** Versioned local approval history. Financial and stock rules belong to workflow policies. */
export type ApprovalValue = null | boolean | number | string | ApprovalValue[] | { [key: string]: ApprovalValue };
export type ApprovalStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'cancelled' | 'posted';

interface ApprovalCommandBase {
  commandId: string;
  requestId: string;
}

export type ApprovalCommand = ApprovalCommandBase & (
  | { action: 'create'; kind: string; payload: ApprovalValue }
  | { action: 'revise'; expectedRevision: number; payload: ApprovalValue }
  | { action: 'submit' | 'post'; expectedRevision: number }
  | { action: 'approve' | 'reject' | 'cancel'; expectedRevision: number; reason: string }
);

export interface ApprovalEvent {
  command: ApprovalCommand;
  actorId: string;
  actorName: string;
  actorRole: string;
  timestamp: string;
  auditId: string;
  /** Canonical submitted content. This detects inconsistencies, not local tampering. */
  payloadBinding?: string;
  effectIds?: string[];
}

export interface ApprovalWorkflowState {
  version: 1;
  events: ApprovalEvent[];
}

export interface ApprovalRequest {
  id: string;
  kind: string;
  ownerId: string;
  status: ApprovalStatus;
  revision: number;
  payload: ApprovalValue;
  submittedRevision?: number;
  approverId?: string;
  approvedRevision?: number;
}

export interface ApprovalReceipt {
  requestId: string;
  commandId: string;
  revision: number;
  status: ApprovalStatus;
  auditId: string;
  effectIds: readonly string[];
}

export type ApprovalErrorCode = 'invalid' | 'denied' | 'stale' | 'conflict' | 'transition' | 'unavailable';
export class ApprovalError extends Error {
  constructor(readonly code: ApprovalErrorCode, message: string) {
    super(message);
    this.name = 'ApprovalError';
  }
}

export function isApprovalId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value);
}

export function approvalObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function invalid(message: string): never {
  throw new ApprovalError('invalid', message);
}

/** Bounded canonical JSON for approved content and command replay comparison. */
export function approvalBinding(input: unknown): string {
  let remaining = 8192;
  const visit = (value: unknown, depth: number): string => {
    if (--remaining < 0 || depth > 24) return invalid('Approval content is too complex.');
    if (value === null || typeof value === 'boolean') return JSON.stringify(value);
    if (typeof value === 'string' && value.length <= 32768) return JSON.stringify(value);
    if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
    if (Array.isArray(value)) {
      if (value.length > remaining) return invalid('Approval content is too complex.');
      return '[' + Array.from(value, item => visit(item, depth + 1)).join(',') + ']';
    }
    if (approvalObject(value)) {
      return '{' + Object.keys(value).sort().map(key => {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor' || key.length > 256) {
          return invalid('Approval content has an unsupported field.');
        }
        return JSON.stringify(key) + ':' + visit(value[key], depth + 1);
      }).join(',') + '}';
    }
    return invalid('Approval content must be plain JSON with finite numbers.');
  };
  const json = visit(input, 0);
  if (json.length > 65536) return invalid('Approval content is too large.');
  return json;
}

const commandFields = {
  create: ['kind', 'payload'],
  revise: ['expectedRevision', 'payload'],
  submit: ['expectedRevision'],
  approve: ['expectedRevision', 'reason'],
  reject: ['expectedRevision', 'reason'],
  cancel: ['expectedRevision', 'reason'],
  post: ['expectedRevision']
} as const;

function reasonIsValid(reason: unknown): reason is string {
  return typeof reason === 'string' && reason.trim().length > 0 && reason.length <= 1024;
}

export function validateApprovalCommand(input: unknown): asserts input is ApprovalCommand {
  if (!approvalObject(input) || !isApprovalId(input.commandId) || !isApprovalId(input.requestId) ||
      typeof input.action !== 'string' || !Object.hasOwn(commandFields, input.action)) {
    return invalid('Invalid approval command identity or action.');
  }
  const fields = commandFields[input.action as ApprovalCommand['action']];
  const keys = new Set(['action', 'commandId', 'requestId', ...fields]);
  if (Object.keys(input).length !== keys.size || Object.keys(input).some(key => !keys.has(key))) {
    return invalid('Invalid approval command fields.');
  }
  if (input.action === 'create' ? !isApprovalId(input.kind) :
    !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1) {
    return invalid('Invalid workflow kind or request revision.');
  }
  if ('reason' in input && !reasonIsValid(input.reason)) return invalid('A decision requires a reason.');
  approvalBinding(input);
}

export function approvalEventBinding(previous: ApprovalRequest | undefined, action: ApprovalCommand['action']): string | undefined {
  return previous && (action === 'submit' || action === 'approve' || action === 'reject' || action === 'post')
    ? approvalBinding(previous.payload)
    : undefined;
}

export function advanceApproval(previous: ApprovalRequest | undefined, event: ApprovalEvent): ApprovalRequest {
  const { command, actorId } = event;
  if (command.action === 'create') {
    if (previous) throw new ApprovalError('conflict', 'This approval request already exists.');
    return { id: command.requestId, ownerId: actorId, kind: command.kind, revision: 1, status: 'draft', payload: command.payload };
  }
  if (!previous || previous.revision !== command.expectedRevision) {
    throw new ApprovalError('stale', 'The approval request revision changed.');
  }
  const { status, ownerId } = previous;
  if (actorId !== ownerId && (command.action === 'revise' || command.action === 'submit' || command.action === 'cancel')) {
    throw new ApprovalError('denied', 'Only the request owner may perform this action.');
  }
  if (actorId === ownerId && (command.action === 'approve' || command.action === 'reject')) {
    throw new ApprovalError('denied', 'The request owner cannot review their own request.');
  }
  if (event.payloadBinding !== approvalEventBinding(previous, command.action)) {
    throw new ApprovalError('stale', 'Approval content no longer matches the bound request.');
  }
  const updated = { ...previous, revision: previous.revision + 1 };
  switch (command.action) {
    case 'revise':
      if (status === 'draft' || status === 'submitted' || status === 'rejected' || status === 'approved') {
        return { id: updated.id, kind: updated.kind, ownerId, payload: command.payload, revision: updated.revision, status: 'draft' };
      }
      break;
    case 'submit':
      if (status === 'draft') return { ...updated, status: 'submitted', submittedRevision: updated.revision };
      break;
    case 'approve':
      if (status === 'submitted') return { ...updated, status: 'approved', approverId: actorId, approvedRevision: updated.revision };
      break;
    case 'reject':
      if (status === 'submitted') return { ...updated, status: 'rejected' };
      break;
    case 'cancel':
      if (status !== 'posted' && status !== 'cancelled') return { ...updated, status: 'cancelled' };
      break;
    case 'post':
      if (status === 'approved') return { ...updated, status: 'posted' };
      break;
  }
  throw new ApprovalError('transition', 'This approval action is not allowed in the current status.');
}

export function approvalReceipt(request: ApprovalRequest, event: ApprovalEvent): ApprovalReceipt {
  return { requestId: request.id, commandId: event.command.commandId, revision: request.revision,
    status: request.status, auditId: event.auditId, effectIds: [...event.effectIds ?? []] };
}

export function readApprovalHistory(state?: ApprovalWorkflowState) {
  const requests = new Map<string, ApprovalRequest>();
  const commands = new Map<string, { event: ApprovalEvent; receipt: ApprovalReceipt }>();
  const auditIds = new Set<string>();
  const effectIds = new Set<string>();
  for (const event of state?.events ?? []) {
    const { command, auditId } = event;
    if (commands.has(command.commandId) || auditIds.has(auditId)) invalid('Approval history contains a duplicate command or audit ID.');
    for (const id of event.effectIds ?? []) {
      if (effectIds.has(id)) invalid('Approval history contains a duplicate effect ID.');
      effectIds.add(id);
    }
    const request = advanceApproval(requests.get(command.requestId), event);
    requests.set(request.id, request);
    commands.set(command.commandId, { event, receipt: approvalReceipt(request, event) });
    auditIds.add(auditId);
  }
  return { requests, commands };
}

const eventKeys = new Set(['command', 'actorId', 'actorName', 'actorRole', 'timestamp', 'auditId', 'payloadBinding', 'effectIds']);

export function validateApprovalWorkflow(value: unknown): string | undefined {
  if (value === undefined) return;
  if (!approvalObject(value) || value.version !== 1 || Object.keys(value).length !== 2 || !Array.isArray(value.events)) {
    return 'Invalid approval workflow state or version.';
  }
  try {
    for (const event of value.events) {
      if (!approvalObject(event) || Object.keys(event).some(key => !eventKeys.has(key)) ||
          !isApprovalId(event.actorId) || !isApprovalId(event.auditId) || !reasonIsValid(event.actorName) || !reasonIsValid(event.actorRole) ||
          typeof event.timestamp !== 'string' || !Number.isFinite(Date.parse(event.timestamp))) {
        return 'Invalid approval event metadata.';
      }
      validateApprovalCommand(event.command);
      const needsBinding = ['submit', 'approve', 'reject', 'post'].includes(event.command.action);
      if (needsBinding ? typeof event.payloadBinding !== 'string' : event.payloadBinding !== undefined) {
        return 'Invalid approval payload binding.';
      }
      if (event.command.action === 'post'
        ? !Array.isArray(event.effectIds) || !event.effectIds.length || event.effectIds.length > 128 || !event.effectIds.every(isApprovalId)
        : event.effectIds !== undefined) {
        return 'Invalid approval effect identifiers.';
      }
    }
    readApprovalHistory(value as unknown as ApprovalWorkflowState);
  } catch (error) {
    return error instanceof ApprovalError ? error.message : 'Invalid approval workflow history.';
  }
}

/** Additive backup merge cannot import or discard posting receipts independently of their effects. */
export function matchesApprovalHistory(left?: ApprovalWorkflowState, right?: ApprovalWorkflowState): boolean {
  return JSON.stringify(left?.events ?? []) === JSON.stringify(right?.events ?? []);
}
