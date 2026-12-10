import { can, type UserLike } from './permissions';

export function canViewRiskInbox(user: UserLike | null | undefined): boolean {
  return can(user, 'viewReports') && can(user, 'viewFinancials');
}

export function canReviewRiskInbox(user: UserLike | null | undefined): boolean {
  return canViewRiskInbox(user) && can(user, 'manageAuditLogs');
}
