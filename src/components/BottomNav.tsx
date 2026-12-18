import { BarChart3, BookOpen, Home, NotebookPen, User } from 'lucide-react';
import { navigate, type AppRoute } from '../utils/router';

interface BottomNavProps {
  currentRoute: AppRoute;
}

interface NavItem {
  id: 'dashboard' | 'books' | 'journal' | 'stats' | 'profile';
  label: string;
  path: string;
  Icon: typeof BookOpen;
}

const NAV_ITEMS: readonly NavItem[] = [
  { id: 'dashboard', label: 'Beranda', path: '/', Icon: Home },
  { id: 'books', label: 'Buku', path: '/books', Icon: BookOpen },
  { id: 'journal', label: 'Jurnal', path: '/journal', Icon: NotebookPen },
  { id: 'stats', label: 'Statistik', path: '/stats', Icon: BarChart3 },
  { id: 'profile', label: 'Profil', path: '/profile', Icon: User },
];

export function BottomNav({ currentRoute }: BottomNavProps) {
  const activeId =
    currentRoute.name === 'book-detail' ? 'books' : currentRoute.name;

  return (
    <nav
      aria-label="Navigasi utama"
      data-surface="ink"
      className="fixed left-1/2 -translate-x-1/2 z-40 w-[min(calc(100%-24px),360px)] h-[52px] rounded-[var(--radius-lg)] bg-[var(--ink)] p-1"
      style={{ bottom: 'calc(10px + env(safe-area-inset-bottom, 0px))' }}
    >
      <ul className="grid grid-cols-5 h-full gap-1 list-none m-0 p-0">
        {NAV_ITEMS.map(({ id, label, path, Icon }) => {
          const isActive = activeId === id;
          return (
            <li key={id} className="flex">
              <button
                type="button"
                onClick={() => navigate(path)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full h-full flex flex-col items-center justify-center gap-0.5 rounded-[12px] text-[11px] leading-none font-semibold cursor-pointer border-0 transition-colors duration-150 ${
                  isActive
                    ? 'bg-[var(--terracotta)] text-[var(--ink)]'
                    : 'bg-transparent text-[var(--cream-75)] hover:text-[var(--cream)]'
                }`}
              >
                <Icon
                  size={18}
                  strokeWidth={isActive ? 2.2 : 1.75}
                  className="shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate max-w-full px-0.5">{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
