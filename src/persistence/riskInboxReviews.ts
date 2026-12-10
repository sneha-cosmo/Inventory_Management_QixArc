import { Clock } from '../rules/clock';
import { canReviewRiskInbox } from '../rules/riskInboxAccess';
import type { RiskReviewStatus } from '../rules/riskInbox';
import type { UserLike } from '../rules/permissions';

export interface RiskReview {
  alertId: string;
  status: RiskReviewStatus;
  reviewerId: string;
  reviewerName: string;
  reviewedAt: string;
}

export interface RiskReviewStorage {
  read: () => Promise<RiskReview[]>;
  put: (review: RiskReview) => Promise<void>;
}

const DB_NAME = 'invpredict-risk-inbox';
const STORE_NAME = 'reviews';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME, { keyPath: 'alertId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, mode);
      const request = run(tx.objectStore(STORE_NAME));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? request.error ?? new Error('Review transaction aborted'));
    });
  } finally {
    database.close();
  }
}

function isRiskReview(record: unknown): record is RiskReview {
  if (typeof record !== 'object' || record === null) return false;
  const review = record as Partial<RiskReview>;
  return typeof review.alertId === 'string' && typeof review.reviewerId === 'string' &&
    typeof review.reviewerName === 'string' && typeof review.reviewedAt === 'string' &&
    (review.status === 'open' || review.status === 'reviewed' || review.status === 'dismissed');
}

export const indexedDbRiskReviews: RiskReviewStorage = {
  async read() {
    const records = await transaction('readonly', store => store.getAll());
    return records.filter(isRiskReview);
  },
  async put(review) {
    await transaction('readwrite', store => store.put(review));
  }
};

export async function clearRiskInboxReviews(): Promise<void> {
  if (typeof globalThis.indexedDB === 'undefined') return;
  await transaction('readwrite', store => store.clear());
}

export async function saveRiskReview(
  storage: RiskReviewStorage,
  user: UserLike | null | undefined,
  alertId: string,
  status: RiskReviewStatus,
  now: Date = Clock.getCurrentDate()
): Promise<RiskReview | null> {
  if (!user?.id || !canReviewRiskInbox(user) || !alertId) return null;
  const reviewedAt = Clock.formatDateTime(now);
  if (!reviewedAt) return null;
  const review = { alertId, status, reviewerId: user.id, reviewerName: user.name || user.id, reviewedAt };
  await storage.put(review);
  return review;
}
