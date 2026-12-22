import { useEffect, useRef } from 'react';
import gsap from 'gsap';

export const FIRST_SPLASH_STORAGE_KEY = 'follion_first_splash_seen';
const MIN_FIRST_SPLASH_MS = 1000;

declare global {
  interface Window {
    __follionFirstSplashStart?: number;
  }
}

interface SplashProps {
  ready: boolean;
}

export function Splash({ ready }: SplashProps) {
  const dismissedRef = useRef(false);

  useEffect(() => {
    if (!ready || dismissedRef.current) return;

    const splashEl = document.getElementById('boot-splash');
    if (!splashEl) {
      dismissedRef.current = true;
      return;
    }

    let isFirstOpen = false;
    try {
      isFirstOpen = localStorage.getItem(FIRST_SPLASH_STORAGE_KEY) !== '1';
    } catch {
      isFirstOpen = false;
    }

    const markSeen = () => {
      try {
        localStorage.setItem(FIRST_SPLASH_STORAGE_KEY, '1');
      } catch {
        // Abaikan jika penyimpanan diblokir
      }
    };

    const restoreBackground = () => {
      document.documentElement.style.backgroundColor = '';
      document.body.style.backgroundColor = '';
    };

    if (!isFirstOpen) {
      dismissedRef.current = true;
      restoreBackground();
      splashEl.remove();
      return;
    }

    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    const startedAt = window.__follionFirstSplashStart ?? Date.now();
    const elapsed = Date.now() - startedAt;
    const waitMs = Math.max(0, MIN_FIRST_SPLASH_MS - elapsed);

    let tween: gsap.core.Tween | null = null;
    const timer = window.setTimeout(() => {
      if (reduceMotion) {
        dismissedRef.current = true;
        restoreBackground();
        splashEl.remove();
        markSeen();
        return;
      }

      restoreBackground();
      tween = gsap.to(splashEl, {
        opacity: 0,
        duration: 0.35,
        ease: 'power2.out',
        onComplete: () => {
          dismissedRef.current = true;
          splashEl.remove();
          markSeen();
        },
      });
    }, waitMs);

    return () => {
      window.clearTimeout(timer);
      tween?.kill();
    };
  }, [ready]);

  return null;
}
