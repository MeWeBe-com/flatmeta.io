/**
 * Map menus (2 Dec 2026): right-click on the map or a character on desktop, long-press (~500 ms) on a character on
 * touch screens, and the speech-bubble text. Plain logic, so it is unit-tested without a browser.
 */

/** How long a finger must stay down on a character to open its menu. */
export const LONG_PRESS_MS = 500;
/** A press that moves further than this (px) is a pan, not a long-press. */
export const LONG_PRESS_SLOP = 10;
/** Speech bubbles: at most this many characters, then an ellipsis. */
export const BUBBLE_MAX = 90;

/**
 * The text shown in a speech bubble: whitespace collapsed, cut to BUBBLE_MAX characters (never inside an emoji).
 * It is always set with textContent, so HTML in a message is shown as text and never runs.
 */
export function bubbleText(text: string): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > BUBBLE_MAX ? `${chars.slice(0, BUBBLE_MAX - 1).join('').trimEnd()}…` : chars.join('');
}

/** Where to draw a menu opened at (x, y) so that it stays fully on screen, 8 px from every edge. */
export function menuPosition(x: number, y: number, w: number, h: number, vw: number, vh: number): { left: number; top: number } {
  const m = 8;
  const left = Math.max(m, Math.min(x, vw - w - m));
  const top = Math.max(m, Math.min(y, vh - h - m));
  return { left, top };
}

type PointerLike = Event & { pointerType?: string; clientX?: number; clientY?: number };

/**
 * Calls onLong(x, y) when a touch or pen stays down on `el` for LONG_PRESS_MS without moving. Mouse presses are left
 * to the right-click (contextmenu) handler. Returns a function telling whether the last press was a long-press, so
 * the click that follows it can be ignored, and a cleanup function.
 */
export function attachLongPress(el: EventTarget, onLong: (x: number, y: number) => void, ms = LONG_PRESS_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: [number, number] = [0, 0];
  let fired = false;
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const down = (e: Event) => {
    const p = e as PointerLike;
    if (p.pointerType === 'mouse') return;
    fired = false;
    start = [p.clientX ?? 0, p.clientY ?? 0];
    cancel();
    timer = setTimeout(() => {
      timer = null;
      fired = true;
      onLong(start[0], start[1]);
    }, ms);
  };
  const move = (e: Event) => {
    const p = e as PointerLike;
    if (timer && Math.hypot((p.clientX ?? 0) - start[0], (p.clientY ?? 0) - start[1]) > LONG_PRESS_SLOP) cancel();
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', cancel);
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('pointerleave', cancel);
  return {
    /** True once, right after a long-press fired: the click it produces should not also open the card. */
    consumeLongPress: () => {
      const f = fired;
      fired = false;
      return f;
    },
    dispose: () => {
      cancel();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', cancel);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('pointerleave', cancel);
    },
  };
}
