import { useSyncExternalStore } from 'react';
import type { UserAvatar, UserProfile } from '../types';
import { blobToDataUrl } from './imageHelpers';

export interface ProfileSnapshot {
  profile: UserProfile | null;
  avatarUrl: string | null;
  avatarUpdatedAt: string | null;
  loaded: boolean;
}

let snapshot: ProfileSnapshot = {
  profile: null,
  avatarUrl: null,
  avatarUpdatedAt: null,
  loaded: false,
};

let avatarSeq = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getProfileSnapshot(): ProfileSnapshot {
  return snapshot;
}

export function subscribeProfile(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function applyAvatarAsync(
  avatar: UserAvatar | null | undefined,
  seq: number
): Promise<void> {
  if (!avatar || !avatar.blob || avatar.blob.size <= 0) {
    if (seq !== avatarSeq) return;
    if (snapshot.avatarUrl !== null || snapshot.avatarUpdatedAt !== null) {
      snapshot = {
        ...snapshot,
        avatarUrl: null,
        avatarUpdatedAt: null,
      };
      emit();
    }
    return;
  }

  try {
    const dataUrl = await blobToDataUrl(avatar.blob);
    if (seq !== avatarSeq) return;
    snapshot = {
      ...snapshot,
      avatarUrl: dataUrl,
      avatarUpdatedAt: avatar.updatedAt,
    };
    emit();
  } catch {
    if (seq !== avatarSeq) return;
    snapshot = {
      ...snapshot,
      avatarUrl: null,
      avatarUpdatedAt: null,
    };
    emit();
  }
}

export async function hydrateProfileStore(
  profile: UserProfile | null,
  avatar?: UserAvatar | null
): Promise<void> {
  const seq = ++avatarSeq;
  snapshot = {
    ...snapshot,
    profile,
    loaded: true,
    ...(avatar ? {} : { avatarUrl: null, avatarUpdatedAt: null }),
  };
  emit();
  await applyAvatarAsync(avatar, seq);
}

export function setStoredProfile(profile: UserProfile | null): void {
  snapshot = {
    ...snapshot,
    profile,
    loaded: true,
  };
  emit();
}

export async function updateAvatarInStore(
  avatar: UserAvatar | null
): Promise<void> {
  const seq = ++avatarSeq;
  await applyAvatarAsync(avatar, seq);
}

export function resetProfileStore(): void {
  avatarSeq += 1;
  snapshot = {
    profile: null,
    avatarUrl: null,
    avatarUpdatedAt: null,
    loaded: true,
  };
  emit();
}

export function useProfile(): ProfileSnapshot {
  return useSyncExternalStore(
    subscribeProfile,
    getProfileSnapshot,
    getProfileSnapshot
  );
}
