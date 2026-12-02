'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { menuPosition } from '@/lib/map-menu';

export interface MapMenuItem {
  label: string;
  onSelect: () => void;
}
export interface MapMenu {
  x: number;
  y: number;
  /** Read by screen readers as the menu's name, e.g. the character's name. */
  title: string;
  items: MapMenuItem[];
}

/**
 * The map's context menus (2 Dec 2026): right-click on the ground ("Move to"), and right-click or long-press on a
 * character. Kept on screen, focus on the first item, closes on Esc, a click outside, scrolling or resizing.
 */
export function MapContextMenu({ menu, onClose }: { menu: MapMenu | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!menu || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    setPos(menuPosition(menu.x, menu.y, r.width, r.height, window.innerWidth, window.innerHeight));
    ref.current.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }
    };
    // Opened by a long-press: ignore the finger lifting off (it is not a click outside).
    const t = setTimeout(() => window.addEventListener('pointerdown', away), 0);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('wheel', onClose, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('wheel', onClose);
    };
  }, [menu, onClose]);

  if (!menu) return null;
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={menu.title}
      data-testid="map-menu"
      className="fixed z-50 min-w-44 surface p-1.5 shadow-2xl animate-pop"
      style={pos ? { left: pos.left, top: pos.top } : { left: menu.x, top: menu.y, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="px-3 pt-1 pb-1.5 text-xs muted truncate max-w-56" aria-hidden="true">{menu.title}</div>
      {menu.items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className="flex items-center w-full min-h-11 px-3 rounded-xl text-sm text-left hover:bg-white/5 focus:bg-white/5 outline-none"
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
