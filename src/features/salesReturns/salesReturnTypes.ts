import type { ApprovalPostingContext } from '../../services/approvalEngine';
import type { Batch, InventoryItem, Payment, StockLevel } from '../../types';

export const quarantineConditions = ['faulty', 'damaged', 'expired', 'unsellable'] as const;
export type QuarantineCondition = typeof quarantineConditions[number];

export interface SalesPostingIdentity {
  id: string;
  operationId: string;
  requestId: string;
  postedAt: string;
  postedBy: string;
}

export interface ReturnQuantitySplit {
  condition: QuarantineCondition;
  quantity: number;
}

export interface SalesReturnLine {
  lineIndex: number;
  itemId: string;
  warehouseId: string;
  quantity: number;
  resalableQuantity: number;
  batchId?: string;
  quarantine: ReturnQuantitySplit[];
}

export interface SalesReturnRecord extends SalesPostingIdentity {
  invoiceId: string;
  customerId: string;
  reason: string;
  lines: SalesReturnLine[];
}

export interface CreditComponents {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface SalesCreditLine extends CreditComponents {
  lineIndex: number;
  itemId: string;
  quantity: number;
  gstRate: number;
}

export interface SalesCreditNote extends SalesPostingIdentity, CreditComponents {
  returnId: string;
  invoiceId: string;
  customerId: string;
  lines: SalesCreditLine[];
}

export interface CustomerRefund extends SalesPostingIdentity {
  creditNoteId: string;
  invoiceId: string;
  customerId: string;
  amountPaise: number;
  method: Payment['method'];
  reference: string;
}

export interface ReturnDisposition extends SalesPostingIdentity {
  returnId: string;
  invoiceId: string;
  itemId: string;
  warehouseId: string;
  lineIndex: number;
  condition: QuarantineCondition;
  quantity: number;
  status: 'quarantined';
}

export interface SalesReturnCollections {
  salesReturns: SalesReturnRecord[];
  creditNotes: SalesCreditNote[];
  customerRefunds: CustomerRefund[];
  returnDispositions: ReturnDisposition[];
}

export type SalesReturnData = ApprovalPostingContext['snapshot']['data'] & SalesReturnCollections;

export interface SalesReturnDraft {
  invoiceId: string;
  reason: string;
  lines: SalesReturnLine[];
}

export interface SalesReturnEvidence extends SalesReturnDraft {
  customerId: string;
  invoiceBinding: string;
  stockBinding: string;
  priorReturnsBinding: string;
}

export interface CustomerRefundDraft {
  creditNoteId: string;
  amountPaise: number;
  method: Payment['method'];
  reference: string;
}

export interface CustomerRefundEvidence extends CustomerRefundDraft {
  invoiceId: string;
  customerId: string;
  balanceBinding: string;
}

export interface SalesReturnEffects {
  inventory?: InventoryItem[];
  stockLevels?: StockLevel[];
  batches?: Batch[];
  salesReturns?: SalesReturnRecord[];
  creditNotes?: SalesCreditNote[];
  customerRefunds?: CustomerRefund[];
  returnDispositions?: ReturnDisposition[];
}

export interface SalesReturnPostingResult {
  changes: SalesReturnEffects;
  effectIds: string[];
}
