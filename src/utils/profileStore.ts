import { useSyncExternalStore } from 'react';
import type { UserAvatar, UserProfile } from '../types';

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

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function revokeUrlSafely(url: string | null): void {
  if (!url) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Abaikan jika URL sudah dicabut
  }
}

export function getProfileSnapshot(): ProfileSnapshot {
  return snapshot;
}

export function subscribeProfile(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function hydrateProfileStore(
  profile: UserProfile | null,
  avatar?: UserAvatar | null
): void {
  const prevUrl = snapshot.avatarUrl;
  const nextUrl = avatar?.blob ? URL.createObjectURL(avatar.blob) : null;
  snapshot = {
    profile,
    avatarUrl: nextUrl,
    avatarUpdatedAt: avatar?.updatedAt ?? null,
    loaded: true,
  };
  if (prevUrl && prevUrl !== nextUrl) {
    revokeUrlSafely(prevUrl);
  }
  emit();
}

export function setStoredProfile(profile: UserProfile | null): void {
  snapshot = {
    ...snapshot,
    profile,
    loaded: true,
  };
  emit();
}

export function updateAvatarInStore(avatar: UserAvatar | null): void {
  const prevUrl = snapshot.avatarUrl;
  const nextUrl = avatar?.blob ? URL.createObjectURL(avatar.blob) : null;
  snapshot = {
    ...snapshot,
    avatarUrl: nextUrl,
    avatarUpdatedAt: avatar?.updatedAt ?? null,
  };
  if (prevUrl && prevUrl !== nextUrl) {
    revokeUrlSafely(prevUrl);
  }
  emit();
}

export function resetProfileStore(): void {
  const prevUrl = snapshot.avatarUrl;
  snapshot = {
    profile: null,
    avatarUrl: null,
    avatarUpdatedAt: null,
    loaded: true,
  };
  revokeUrlSafely(prevUrl);
  emit();
}

export function useProfile(): ProfileSnapshot {
  return useSyncExternalStore(
    subscribeProfile,
    getProfileSnapshot,
    getProfileSnapshot
  );
}
