import { normalizePostingRecords } from '../persistence/postingRecords';
import { customerRefundPolicy, salesReturnPolicy } from '../features/salesReturns/salesReturns';
import { planPurchaseReturn, planSupplierSettlement, purchaseReturnPolicy, supplierSettlementPolicy } from '../rules/purchaseReturns';
import { planStockTakePosting } from '../rules/stockTake';
import type { ApprovalPolicy } from './approvalEngine';
import type { Phase2WorkflowKind } from './workspaceApprovalAdapter';

/** Reviewed policies shared by the workspace adapter. The store controls whether posting is enabled. */
export const phase2Policies = {
  'stock-take': {
    makerPermissions: ['makeAdjustments'],
    postingPermissions: ['makeAdjustments'],
    writableCollections: ['stockTakes', 'inventory', 'stockLevels', 'batches', 'adjustments'],
    planPosting: context => planStockTakePosting(context, normalizePostingRecords(context.snapshot.data).stockTakes)
  },
  'sales-return': salesReturnPolicy,
  'customer-refund': customerRefundPolicy,
  'purchase-return': {
    ...purchaseReturnPolicy,
    planPosting: context => planPurchaseReturn(context, normalizePostingRecords(context.snapshot.data))
  },
  'supplier-return-settlement': {
    ...supplierSettlementPolicy,
    planPosting: context => planSupplierSettlement(context, normalizePostingRecords(context.snapshot.data))
  }
} satisfies Record<Phase2WorkflowKind, ApprovalPolicy>;
