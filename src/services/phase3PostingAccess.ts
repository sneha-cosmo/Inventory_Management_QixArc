import { can, type UserLike } from '../rules/permissions';
import { phase2Policies } from './phase2Policies';
import type { Phase2WorkflowKind } from './workspaceApprovalAdapter';

/** Production builds have no enabling runtime switch. The fixture mode runs only on loopback in Vite development. */
export function permitsFixturePosting(): boolean {
  const env = (import.meta as ImportMeta & { env?: { DEV?: boolean; MODE?: string } }).env;
  return env?.DEV === true && env.MODE === 'phase3-fixture' &&
    typeof location !== 'undefined' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
}

export function isPhase3Kind(kind: string): kind is Phase2WorkflowKind {
  return Object.hasOwn(phase2Policies, kind);
}

export function permitsWorkflow(user: UserLike | undefined, kind: string, stage: 'maker' | 'post') {
  if (!isPhase3Kind(kind)) return false;
  const policy = phase2Policies[kind];
  return (stage === 'maker' ? policy.makerPermissions : policy.postingPermissions).every(permission => can(user, permission));
}
