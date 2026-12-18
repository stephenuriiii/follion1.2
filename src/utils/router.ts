import { useEffect, useState } from 'react';
import type { BookStatus } from '../types';

export type AppRoute =
  | { name: 'dashboard' }
  | { name: 'books'; initialStatus?: BookStatus }
  | { name: 'book-detail'; bookId: string; initialTab?: 'history' | 'notes' }
  | { name: 'pdf-reader'; bookId: string }
  | { name: 'journal' }
  | { name: 'stats' }
  | { name: 'profile' };

const VALID_STATUSES: readonly BookStatus[] = ['want', 'reading', 'paused', 'read'];

let inAppNavigationDepth = 0;
let pendingLibrarySearchFocus = false;

export function requestLibrarySearchFocus(): void {
  pendingLibrarySearchFocus = true;
}

export function consumeLibrarySearchFocus(): boolean {
  if (!pendingLibrarySearchFocus) return false;
  pendingLibrarySearchFocus = false;
  return true;
}

export function parseHashRoute(rawHash: string): AppRoute {
  const withoutHash = rawHash.replace(/^#/, '') || '/';
  const qIndex = withoutHash.indexOf('?');
  const path = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash;
  const search = qIndex >= 0 ? withoutHash.slice(qIndex + 1) : '';
  const params = new URLSearchParams(search);

  if (path === '/books') {
    const rawStatus = params.get('status');
    const initialStatus = VALID_STATUSES.includes(rawStatus as BookStatus)
      ? (rawStatus as BookStatus)
      : undefined;
    return { name: 'books', initialStatus };
  }
  if (path === '/journal') return { name: 'journal' };
  if (path === '/stats') return { name: 'stats' };
  if (path === '/profile') return { name: 'profile' };
  if (path.startsWith('/baca/')) {
    const bookId = decodeURIComponent(path.slice('/baca/'.length)).trim();
    if (bookId) {
      return { name: 'pdf-reader', bookId };
    }
  }
  if (path.startsWith('/book/')) {
    const bookId = decodeURIComponent(path.slice('/book/'.length)).trim();
    if (bookId) {
      const tabParam = params.get('tab');
      const initialTab = tabParam === 'notes' ? 'notes' : undefined;
      return { name: 'book-detail', bookId, initialTab };
    }
  }
  return { name: 'dashboard' };
}

export function navigate(path: string): void {
  const normalized = path.startsWith('#')
    ? path
    : `#${path.startsWith('/') ? path : `/${path}`}`;
  if (window.location.hash !== normalized) {
    window.location.hash = normalized;
  }
}

export function goBackOrFallback(fallbackPath: string = '/books'): void {
  if (inAppNavigationDepth > 0 && window.history.length > 1) {
    window.history.back();
    return;
  }
  navigate(fallbackPath);
}

export function useHashRoute(): AppRoute {
  const [route, setRoute] = useState<AppRoute>(() =>
    parseHashRoute(window.location.hash)
  );

  useEffect(() => {
    const onHashChange = () => {
      inAppNavigationDepth += 1;
      setRoute(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return route;
}
