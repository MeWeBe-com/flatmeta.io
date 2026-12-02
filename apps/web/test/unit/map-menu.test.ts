import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachLongPress, bubbleText, BUBBLE_MAX, LONG_PRESS_MS, menuPosition } from '../../src/lib/map-menu';

/** 2 Dec 2026: map context menus (right-click / long-press) and chat speech bubbles. */
const pointer = (type: string, pointerType: string, x = 100, y = 100) => Object.assign(new Event(type), { pointerType, clientX: x, clientY: y });

describe('speech bubble text', () => {
  it('collapses whitespace, keeps short text, caps long text with an ellipsis', () => {
    expect(bubbleText('  hello \n\n  there  ')).toBe('hello there');
    const long = 'word '.repeat(60);
    const b = bubbleText(long);
    expect([...b].length).toBeLessThanOrEqual(BUBBLE_MAX);
    expect(b.endsWith('…')).toBe(true);
  });
  it('never cuts an emoji in half', () => {
    const b = bubbleText('🙂'.repeat(200));
    expect([...b].slice(0, -1).every((c) => c === '🙂')).toBe(true);
  });
  it('leaves HTML as text (it is set with textContent, so it never runs)', () => {
    expect(bubbleText('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('menu position', () => {
  it('opens at the pointer, and stays 8 px inside the screen near the edges', () => {
    expect(menuPosition(100, 100, 200, 150, 1280, 800)).toEqual({ left: 100, top: 100 });
    expect(menuPosition(1250, 780, 200, 150, 1280, 800)).toEqual({ left: 1072, top: 642 });
    expect(menuPosition(-5, -5, 200, 150, 390, 844)).toEqual({ left: 8, top: 8 });
  });
});

describe('long-press', () => {
  afterEach(() => vi.useRealTimers());

  it('fires after ~500 ms of a still touch, and the click that follows is marked as consumed', () => {
    vi.useFakeTimers();
    const el = new EventTarget();
    const onLong = vi.fn();
    const lp = attachLongPress(el, onLong);
    el.dispatchEvent(pointer('pointerdown', 'touch', 40, 60));
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(onLong).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onLong).toHaveBeenCalledWith(40, 60);
    expect(lp.consumeLongPress()).toBe(true);
    expect(lp.consumeLongPress()).toBe(false); // only once
  });

  it('a short tap, a finger that moves (a pan) and a mouse press do not fire', () => {
    vi.useFakeTimers();
    const el = new EventTarget();
    const onLong = vi.fn();
    const lp = attachLongPress(el, onLong);
    el.dispatchEvent(pointer('pointerdown', 'touch'));
    vi.advanceTimersByTime(200);
    el.dispatchEvent(pointer('pointerup', 'touch'));
    vi.advanceTimersByTime(1000);
    el.dispatchEvent(pointer('pointerdown', 'touch', 100, 100));
    el.dispatchEvent(pointer('pointermove', 'touch', 130, 100));
    vi.advanceTimersByTime(1000);
    el.dispatchEvent(pointer('pointerdown', 'mouse'));
    vi.advanceTimersByTime(1000);
    expect(onLong).not.toHaveBeenCalled();
    expect(lp.consumeLongPress()).toBe(false);
    lp.dispose();
  });
});
