export type OutboxOperation = 'upsert' | 'amend' | 'status_transition' | 'delete';
export type OutboxStatus = 'pending' | 'in_flight' | 'conflict' | 'failed';

export interface OutboxEnqueueInput {
  idempotencyKey?: string;
  entityTable: string;
  entityId: string;
  operation: OutboxOperation;
  payload: Record<string, unknown>;
  baseSyncVersion?: number;
  dependencyTier: 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

export interface OutboxEntry {
  id: number;
  idempotencyKey: string;
  entityTable: string;
  entityId: string;
  operation: OutboxOperation;
  payloadJson: string;
  baseSyncVersion: number;
  dependencyTier: number;
  status: OutboxStatus;
  retryCount: number;
  nextRetryAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DigitalHealthIdAllocation {
  shortId: string;
  shortIdStatus: 'local-provisional' | 'confirmed';
  poolTier: '5-digit-pilot' | '6-digit-overflow';
}

export interface SyncCursorState {
  key: string;
  lastServerCursor: string | null;
  lastPushAt: string | null;
  lastPullAt: string | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
}
