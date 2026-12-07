import { can, type UserLike } from './permissions';

export function canViewCustomerIntelligence(user: UserLike | null | undefined): boolean {
  return can(user, 'viewReports') && can(user, 'viewFinancials');
}
