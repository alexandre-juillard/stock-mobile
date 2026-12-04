import {
  createPersistentQueue,
  createQueueEntryId,
  createQueuedEntryMeta,
  type QueueFlushResult,
  type QueuedEntryMeta,
} from '@/services/offline/offline-queue';

interface PendingLogoutRevoke extends QueuedEntryMeta {
  revokeId: string;
  refreshToken: string;
  /** Jeton push de l'appareil, désenregistré en même temps que la session est révoquée. */
  pushToken?: string | null;
}

export interface LogoutRevokeRequest {
  refreshToken: string;
  pushToken?: string;
}

export type FlushPendingLogoutRevokesResult = QueueFlushResult;

const queue = createPersistentQueue<PendingLogoutRevoke>('offline.auth.logout-revokes.v1');

export async function enqueuePendingLogoutRevoke(request: LogoutRevokeRequest): Promise<void> {
  const normalizedRefreshToken = request.refreshToken.trim();
  if (!normalizedRefreshToken) {
    return;
  }

  await queue.append({
    revokeId: createQueueEntryId(),
    refreshToken: normalizedRefreshToken,
    pushToken: request.pushToken?.trim() || null,
    ...createQueuedEntryMeta(),
  });
}

export async function getPendingLogoutRevokesCount(): Promise<number> {
  return queue.count();
}

export async function flushPendingLogoutRevokes(
  sync: (request: LogoutRevokeRequest) => Promise<void>
): Promise<FlushPendingLogoutRevokesResult> {
  return queue.flush((revoke) =>
    sync({ refreshToken: revoke.refreshToken, pushToken: revoke.pushToken || undefined })
  );
}
