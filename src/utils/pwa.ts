export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

let waitingWorker: ServiceWorker | null = null;
const updateListeners = new Set<() => void>();

let activeBusyCount = 0;
let pendingControllerReload = false;
let swReloading = false;

function isEditingOrDialogOpen(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('[role="dialog"]') !== null) return true;
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (active as HTMLElement).isContentEditable === true;
}

export function isReloadBlocked(): boolean {
  return activeBusyCount > 0 || isEditingOrDialogOpen();
}

function flushPendingReloadIfSafe(): void {
  if (!pendingControllerReload || swReloading) return;
  if (isReloadBlocked()) return;
  swReloading = true;
  pendingControllerReload = false;
  window.location.reload();
}

export function beginBusyOperation(): void {
  activeBusyCount += 1;
}

export function endBusyOperation(): void {
  activeBusyCount = Math.max(0, activeBusyCount - 1);
  if (activeBusyCount === 0) {
    window.setTimeout(flushPendingReloadIfSafe, 0);
  }
}

export function notifyUiSettledForReload(): void {
  window.setTimeout(flushPendingReloadIfSafe, 0);
}

export function initInstallPromptListener(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    installListeners.forEach((cb) => cb());
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installListeners.forEach((cb) => cb());
  });
}

export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredInstallPrompt;
}

export function clearDeferredInstallPrompt(): void {
  deferredInstallPrompt = null;
  installListeners.forEach((cb) => cb());
}

export function subscribeInstallPrompt(cb: () => void): () => void {
  installListeners.add(cb);
  return () => installListeners.delete(cb);
}

export function isIosDevice(): boolean {
  const ua = window.navigator.userAgent;
  const isAppleMobile = /iPhone|iPad|iPod/i.test(ua);
  const isIpadOs =
    navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isAppleMobile || isIpadOs;
}

export function isStandaloneMode(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (!navigator.storage || typeof navigator.storage.persist !== 'function') {
    return false;
  }
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export function registerProductionServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    return;
  }

  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (swReloading) return;
    if (isReloadBlocked()) {
      pendingControllerReload = true;
      return;
    }
    swReloading = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        if (registration.waiting) {
          waitingWorker = registration.waiting;
          updateListeners.forEach((cb) => cb());
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (
              installing.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              waitingWorker = registration.waiting ?? installing;
              updateListeners.forEach((cb) => cb());
            }
          });
        });
      })
      .catch((err) => {
        console.warn('Pendaftaran service worker gagal:', err);
      });
  });
}

export function getWaitingServiceWorker(): ServiceWorker | null {
  return waitingWorker;
}

export function subscribeSwUpdate(cb: () => void): () => void {
  updateListeners.add(cb);
  return () => updateListeners.delete(cb);
}

export function applyWaitingServiceWorker(): void {
  if (!waitingWorker) return;
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
}
