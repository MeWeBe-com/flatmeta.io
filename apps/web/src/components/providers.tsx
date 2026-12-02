'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { liveSocket } from '@/lib/live-socket';
import { EMOTE_ICONS, type Emote } from '@/lib/emotes';
import { captureLanding, captureReferral } from '@/lib/referral';
import { api, post } from '@/lib/api';
import { WS_URL } from '@/lib/config';
import type { Activity, ChatMsg, GameResult, MeResponse, Peer, You } from '@/lib/types';
import { t } from '@/lib/i18n';
import { QUIET_KINDS, describeNotification, type AppNotification } from '@/lib/notifications';

// ─── Session ────────────────────────────────────────────────────────────────

interface SessionCtx {
  me: MeResponse;
  loading: boolean;
  refresh: () => Promise<void>;
  signInOpen: boolean;
  openSignIn: (reason?: string, onSuccess?: () => void) => void;
  closeSignIn: () => void;
  signInReason: string | null;
  onSignedIn: () => void;
  signOut: () => Promise<void>;
  /** Update the unread notification count without refetching /me (live events, mark-as-read). */
  setUnread: (fn: (n: number) => number) => void;
}
const Session = createContext<SessionCtx | null>(null);

/**
 * A component rendered outside <Providers> must not take the page down: it gets a signed-out, inert context
 * and we log once (with a stack, so the server or browser log names the component) instead of throwing.
 */
const warned = new Set<string>();
function outsideProvider(name: string) {
  if (warned.has(name)) return;
  warned.add(name);
  console.error(`[flatmeta] ${name}() used outside <Providers>; rendering as a guest. ${new Error().stack ?? ''}`);
}
const noop = () => undefined;
const GUEST_SESSION: SessionCtx = {
  me: { user: null },
  loading: false,
  refresh: async () => undefined,
  signInOpen: false,
  openSignIn: noop,
  closeSignIn: noop,
  signInReason: null,
  onSignedIn: noop,
  signOut: async () => undefined,
  setUnread: noop,
};
export const useSession = () => {
  const ctx = useContext(Session);
  if (!ctx) {
    outsideProvider('useSession');
    return GUEST_SESSION;
  }
  return ctx;
};

function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse>({ user: null });
  const [loading, setLoading] = useState(true);
  const [signInOpen, setSignInOpen] = useState(false);
  const [signInReason, setReason] = useState<string | null>(null);
  const after = useRef<(() => void) | null>(null);

  const refresh = useCallback(async () => {
    try {
      setMe(await api<MeResponse>('/me'));
    } catch {
      setMe({ user: null });
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  // G11: remember a friend's invite code (?ref=) until sign-up.
  // Sign-up source: the first page of this visit and what sent the person here (sessionStorage, sent only at sign-up).
  useEffect(() => {
    captureReferral(location.search);
    captureLanding(location.pathname, location.search, document.referrer);
  }, []);

  const value = useMemo<SessionCtx>(
    () => ({
      me,
      loading,
      refresh,
      signInOpen,
      signInReason,
      openSignIn: (reason, onSuccess) => {
        setReason(reason ?? null);
        after.current = onSuccess ?? null;
        setSignInOpen(true);
      },
      closeSignIn: () => setSignInOpen(false),
      onSignedIn: () => {
        setSignInOpen(false);
        void refresh().then(() => {
          after.current?.();
          after.current = null;
        });
      },
      signOut: async () => {
        await post('/auth/logout');
        setMe({ user: null });
      },
      setUnread: (fn) => setMe((m) => (m.user ? { ...m, unreadNotifications: Math.max(0, fn(m.unreadNotifications ?? 0)) } : m)),
    }),
    [me, loading, refresh, signInOpen, signInReason],
  );
  return <Session.Provider value={value}>{children}</Session.Provider>;
}

// ─── Game feedback (XP toasts, achievements, level-ups, confetti) ──────────

export interface Toast {
  id: number;
  kind: 'xp' | 'achievement' | 'quest' | 'info' | 'error' | 'success';
  title: string;
  body?: string;
  rarity?: string;
  icon?: string;
}

interface GameCtx {
  toasts: Toast[];
  toast: (t: Omit<Toast, 'id'>) => void;
  dismiss: (id: number) => void;
  handleGame: (g: GameResult | null | undefined) => void;
  levelUp: GameResult['levelUp'];
  clearLevelUp: () => void;
  confetti: () => void;
  progressVersion: number;
}
const Game = createContext<GameCtx | null>(null);
const INERT_GAME: GameCtx = { toasts: [], toast: noop, dismiss: noop, handleGame: noop, levelUp: null, clearLevelUp: noop, confetti: noop, progressVersion: 0 };
export const useGame = () => {
  const ctx = useContext(Game);
  if (!ctx) {
    outsideProvider('useGame');
    return INERT_GAME;
  }
  return ctx;
};

const CONFETTI_COLORS = ['#2DE2C4', '#FFC94D', '#8B7CFF', '#FF6B6B', '#3FA9F5'];

function GameProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [levelUp, setLevelUp] = useState<GameResult['levelUp']>(null);
  const [progressVersion, setProgressVersion] = useState(0);
  const seq = useRef(0);
  const { refresh } = useSession();

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (x: Omit<Toast, 'id'>) => {
      const id = ++seq.current;
      setToasts((ts) => [...ts.slice(-4), { ...x, id }]);
      setTimeout(() => dismiss(id), x.kind === 'achievement' ? 6000 : 3800);
    },
    [dismiss],
  );

  const confetti = useCallback(() => {
    if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (let i = 0; i < 70; i++) {
      const el = document.createElement('div');
      el.className = 'confetti-piece';
      el.style.left = `${Math.random() * 100}vw`;
      el.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length]!;
      el.style.animationDuration = `${1.6 + Math.random() * 1.6}s`;
      el.style.animationDelay = `${Math.random() * 0.4}s`;
      el.style.borderRadius = i % 3 === 0 ? '50%' : '2px';
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 3800);
    }
  }, []);

  const handleGame = useCallback(
    (g: GameResult | null | undefined) => {
      if (!g) return;
      if (g.xp > 0) toast({ kind: 'xp', title: t('game.xp', { xp: g.xp }) });
      for (const a of g.achievements) toast({ kind: 'achievement', title: a.name, body: t('game.achievement'), rarity: a.rarity, icon: a.icon });
      for (const q of g.questsCompleted) toast({ kind: 'quest', title: t('game.questDone', { title: q.title }) });
      if (g.levelUp) {
        setLevelUp(g.levelUp);
        confetti();
      } else if (g.achievements.some((a) => a.rarity === 'epic' || a.rarity === 'legendary')) confetti();
      if (g.xp > 0 || g.achievements.length || g.questsCompleted.length) {
        setProgressVersion((v) => v + 1);
        void refresh();
      }
    },
    [toast, confetti, refresh],
  );

  const value = useMemo(
    () => ({ toasts, toast, dismiss, handleGame, levelUp, clearLevelUp: () => setLevelUp(null), confetti, progressVersion }),
    [toasts, toast, dismiss, handleGame, levelUp, confetti, progressVersion],
  );
  return <Game.Provider value={value}>{children}</Game.Provider>;
}

/**
 * Run an action once the visitor has signed in. Pass `arm` as the sign-in dialog's callback; `go` turns true for
 * one render after the session is updated, so the action (run from an effect in the component) sees the new
 * signed-in state. Calling a closure from before sign-in would still think nobody is signed in.
 *
 *   const [arm, go] = useAfterSignIn();
 *   useEffect(() => { if (go) void doIt(); }, [go]);
 */
export function useAfterSignIn() {
  const { me } = useSession();
  const [armed, setArmed] = useState(false);
  const go = armed && !!me.user;
  useEffect(() => {
    if (go) setArmed(false);
  }, [go]);
  return [useCallback(() => setArmed(true), []), go] as const;
}

// ─── Live world (WebSocket) ─────────────────────────────────────────────────

interface LiveCtx {
  online: number;
  activity: Activity[];
  connected: boolean;
  subscribe: (fn: (a: Activity) => void) => () => void;
  /** Who I am on the live socket (guests get an anonymous name and avatar). */
  you: You | null;
  /** Tell the server where my avatar is, and what part of the map I'm looking at. */
  sendMove: (lat: number, lng: number) => void;
  sendView: (b: { west: number; south: number; east: number; north: number } | null) => void;
  sendChat: (scope: 'nearby' | 'dm' | 'clan', body: string, to?: string) => void;
  /** Subscribe to chat messages and server errors. */
  onChat: (fn: (m: ChatMsg) => void) => () => void;
  onChatError: (fn: (message: string, code: string) => void) => () => void;
  /** Subscribe to peer snapshots without re-rendering (used by the map layer). */
  onPeers: (fn: (p: Peer[]) => void) => () => void;
  /** Subscribe to my notifications as they arrive (follows, requests, DMs, clan invites…). */
  onNotification: (fn: (n: AppNotification) => void) => () => void;
  /** Emotes (G9): send one over my avatar, and see the ones sent nearby (`id` is "me" for my own). */
  sendEmote: (emote: Emote) => void;
  onEmote: (fn: (e: { id: string; userId: string | null; emote: Emote }) => void) => () => void;
}
const Live = createContext<LiveCtx | null>(null);
const unsub = () => noop;
const INERT_LIVE: LiveCtx = {
  online: 0,
  activity: [],
  connected: false,
  subscribe: unsub,
  you: null,
  sendMove: noop,
  sendView: noop,
  sendChat: noop,
  onChat: unsub,
  onChatError: unsub,
  onPeers: unsub,
  onNotification: unsub,
  sendEmote: () => undefined,
  onEmote: unsub,
};
export const useLive = () => {
  const ctx = useContext(Live);
  if (!ctx) {
    outsideProvider('useLive');
    return INERT_LIVE;
  }
  return ctx;
};

function LiveProvider({ children }: { children: ReactNode }) {
  const [online, setOnline] = useState(0);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [connected, setConnected] = useState(false);
  const listeners = useRef(new Set<(a: Activity) => void>());
  const chatListeners = useRef(new Set<(m: ChatMsg) => void>());
  const errorListeners = useRef(new Set<(message: string, code: string) => void>());
  const peerListeners = useRef(new Set<(p: Peer[]) => void>());
  const notifyListeners = useRef(new Set<(n: AppNotification) => void>());
  const emoteListeners = useRef(new Set<(e: { id: string; userId: string | null; emote: Emote }) => void>());
  const wsRef = useRef<WebSocket | null>(null);
  const lastView = useRef<string | null>(null);
  const lastMove = useRef<string | null>(null);
  const [you, setYou] = useState<You | null>(null);
  const { me, setUnread, loading: sessionLoading } = useSession();
  const { toast } = useGame();
  const userId = me.user?.id;
  // The socket handler is created once per connection: read the latest callbacks through a ref.
  const onNote = useRef<(n: AppNotification) => void>(() => undefined);
  useEffect(() => {
    onNote.current = (n) => {
      // A DM collapsed into an unread entry (count > 1) is not a new unread row.
      setUnread((u) => u + (n.kind === 'dm' && typeof n.payload.count === 'number' && n.payload.count > 1 ? 0 : 1));
      if (!QUIET_KINDS.has(n.kind)) toast({ kind: 'info', title: describeNotification(n) });
      for (const fn of notifyListeners.current) fn(n);
    };
  }, [setUnread, toast]);

  useEffect(() => {
    api<{ activity: Activity[] }>('/world/activity?limit=20')
      .then((r) => setActivity(r.activity))
      .catch(() => undefined);
    api<{ online: number }>('/world/stats')
      .then((r) => setOnline(r.online))
      .catch(() => undefined);
  }, []);

  // M9: one socket per tab (lib/live-socket.ts), opened once the session is known; a new identity (sign in / out)
  // replaces it so notifications reach the right socket. Backoff with jitter, paused while the tab is hidden.
  useEffect(() => {
    if (sessionLoading) return;
    const url = WS_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/live`;
    const sock = liveSocket(url);
    let ping: ReturnType<typeof setInterval> | null = null;
    sock.start(userId ?? 'guest', {
      onOpen: (ws) => {
        wsRef.current = ws;
        setConnected(true);
        // Re-announce where I am and what I'm looking at after every (re)connect.
        if (lastMove.current) ws.send(lastMove.current);
        if (lastView.current) ws.send(lastView.current);
        if (ping) clearInterval(ping);
        ping = setInterval(() => sock.send('{"type":"ping"}'), 25_000);
      },
      onMessage: (data) => {
        try {
            const msg = JSON.parse(data) as { type: string; online?: number; activity?: Activity; you?: You; avatars?: Peer[]; message?: ChatMsg & { code?: string }; code?: string; notification?: AppNotification };
            if ((msg.type === 'welcome' || msg.type === 'you') && msg.you) setYou(msg.you);
            if (msg.type === 'notification' && msg.notification) onNote.current(msg.notification);
            if (msg.type === 'avatars' && msg.avatars) {
              for (const fn of peerListeners.current) fn(msg.avatars);
            }
            if (msg.type === 'chat' && msg.message) for (const fn of chatListeners.current) fn(msg.message);
            if (msg.type === 'emote') {
              const e = msg as unknown as { id: string; userId: string | null; emote: Emote };
              if (e.emote in EMOTE_ICONS) for (const fn of emoteListeners.current) fn(e);
            }
            if (msg.type === 'error') for (const fn of errorListeners.current) fn(String((msg as unknown as { message?: string }).message ?? 'Something went wrong'), msg.code ?? 'error');
            if (msg.type === 'presence' && typeof msg.online === 'number') setOnline(msg.online);
            if (msg.type === 'activity' && msg.activity) {
              setActivity((list) => [msg.activity!, ...list.filter((a) => a.id !== msg.activity!.id)].slice(0, 30));
              for (const fn of listeners.current) fn(msg.activity);
            }
          } catch {
            /* ignore */
          }
      },
      onClose: () => {
        wsRef.current = null;
        setConnected(false);
        if (ping) clearInterval(ping);
      },
    });
    return () => {
      if (ping) clearInterval(ping);
      sock.stop();
      wsRef.current = null;
    };
  }, [userId, sessionLoading]);

  const value = useMemo<LiveCtx>(() => {
    const sendRaw = (text: string) => {
      const ws = wsRef.current;
      if (ws?.readyState === 1) ws.send(text);
    };
    const add = <T,>(set: Set<T>, fn: T) => {
      set.add(fn);
      return () => {
        set.delete(fn);
      };
    };
    return {
      online,
      activity,
      connected,
      you,
      subscribe: (fn) => add(listeners.current, fn),
      onChat: (fn) => add(chatListeners.current, fn),
      onChatError: (fn) => add(errorListeners.current, fn),
      onPeers: (fn) => add(peerListeners.current, fn),
      onNotification: (fn) => add(notifyListeners.current, fn),
      onEmote: (fn) => add(emoteListeners.current, fn),
      sendEmote: (emote) => sendRaw(JSON.stringify({ type: 'emote', emote })),
      sendMove: (lat, lng) => {
        lastMove.current = JSON.stringify({ type: 'move', lat, lng });
        sendRaw(lastMove.current);
      },
      sendView: (b) => {
        lastView.current = JSON.stringify({ type: 'view', bbox: b ? [b.west, b.south, b.east, b.north] : null });
        sendRaw(lastView.current);
      },
      sendChat: (scope, body, to) => sendRaw(JSON.stringify({ type: 'chat', scope, body, ...(to ? { to } : {}) })),
    };
  }, [online, activity, connected, you]);
  return <Live.Provider value={value}>{children}</Live.Provider>;
}

// ─── Theme ──────────────────────────────────────────────────────────────────

interface ThemeCtx {
  theme: 'dark' | 'light';
  toggle: () => void;
}
const Theme = createContext<ThemeCtx>({ theme: 'dark', toggle: () => undefined });
export const useTheme = () => useContext(Theme);

function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  useEffect(() => {
    try {
      const saved = localStorage.getItem('fm-theme');
      if (saved === 'light' || saved === 'dark') setTheme(saved);
    } catch {
      /* private mode */
    }
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('fm-theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);
  const value = useMemo(() => ({ theme, toggle: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) }), [theme]);
  return <Theme.Provider value={value}>{children}</Theme.Provider>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <SessionProvider>
        <GameProvider>
          <LiveProvider>{children}</LiveProvider>
        </GameProvider>
      </SessionProvider>
    </ThemeProvider>
  );
}
