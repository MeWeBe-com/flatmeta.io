'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Award, Code2, CreditCard, LayoutDashboard, LogOut, Map, Moon, Shield, Sun, User, Building2, Download, Settings } from 'lucide-react';
import { APP_ENV, FLATMETA_SOCIAL, STAGING_DOMAIN } from '@/lib/config';
import { t } from '@/lib/i18n';
import { ErrorBoundary } from './error-boundary';
import { NavMenu } from './nav-menu';
import { NotificationBell } from './notification-bell';
import { useSession, useTheme } from './providers';
import { Avatar, LevelRing, Logo, clsx } from './ui';

export function StagingBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => setShow(APP_ENV === 'staging' || location.hostname === STAGING_DOMAIN), []);
  if (!show) return null;
  return <div className="fixed bottom-0 inset-x-0 z-[80] text-center text-xs font-semibold bg-[var(--color-coral)] text-[#1a0f14] py-0.5">STAGING · {STAGING_DOMAIN} · test payments only</div>;
}

let deferredPrompt: (Event & { prompt: () => Promise<void> }) | null = null;
export function useInstallPrompt() {
  const [can, setCan] = useState(false);
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      deferredPrompt = e as typeof deferredPrompt;
      setCan(true);
    };
    window.addEventListener('beforeinstallprompt', on);
    return () => window.removeEventListener('beforeinstallprompt', on);
  }, []);
  return { can, install: async () => { await deferredPrompt?.prompt(); setCan(false); } };
}

export function UserMenu({ compact = false }: { compact?: boolean }) {
  const { me, openSignIn, signOut, loading } = useSession();
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const { can, install } = useInstallPrompt();
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  if (loading) return <span className="size-10 rounded-full skeleton" />;
  if (!me.user) {
    return (
      // On phones both live in the menu (NavMenu), so the header never runs off a 320 px screen (M3).
      <div className="hidden sm:flex items-center gap-1">
        <button className="icon-btn" onClick={toggle} aria-label={t('nav.theme')}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
        <button className="btn-primary" onClick={() => openSignIn()}>{t('nav.signIn')}</button>
      </div>
    );
  }
  const u = me.user;
  const items = [
    { href: '/dashboard', label: t('nav.dashboard'), icon: LayoutDashboard },
    { href: '/dashboard/plots', label: t('nav.myPlots'), icon: Map },
    { href: '/dashboard/progress', label: t('nav.progress'), icon: Award },
    { href: '/dashboard/orgs', label: t('nav.organisations'), icon: Building2 },
    { href: '/dashboard/billing', label: t('nav.billing'), icon: CreditCard },
    { href: '/dashboard/developers', label: t('nav.developers'), icon: Code2 },
    { href: '/dashboard/settings', label: 'Settings', icon: Settings },
    { href: `/u/${u.username}`, label: t('nav.profile'), icon: User },
    ...(u.role !== 'user' ? [{ href: '/admin', label: t('nav.admin'), icon: Shield }] : []),
  ];
  return (
    <div className="flex items-center gap-2">
      <ErrorBoundary name="NotificationBell">
        <NotificationBell />
      </ErrorBoundary>
      <div className="relative">
      <button className="flex items-center gap-2 rounded-full pl-1 pr-3 h-11 glass" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        {me.progress && !compact ? <LevelRing level={me.progress.level} progress={me.progress.progress} size={36} /> : <Avatar name={u.displayName} url={u.avatarUrl} size={34} />}
        <span className="hidden sm:block text-sm font-semibold max-w-28 truncate">{u.displayName}</span>
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-64 card p-2 z-50 animate-pop" role="menu">
          <div className="px-3 py-2 flex items-center gap-3">
            <Avatar name={u.displayName} url={u.avatarUrl} size={40} />
            <div className="min-w-0">
              <div className="font-semibold truncate">{u.displayName}</div>
              <div className="text-xs muted">@{u.username} · {me.progress?.title ?? u.levelTitle}</div>
            </div>
          </div>
          {me.progress && (
            <div className="px-3 pb-2">
              <div className="flex justify-between text-xs muted mb-1">
                <span>Level {me.progress.level}</span>
                <span>{me.progress.xp - me.progress.levelXp} / {me.progress.nextLevelXp - me.progress.levelXp} XP</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full rounded-full bg-gradient-to-r from-[var(--color-teal)] to-[var(--color-violet)]" style={{ width: `${Math.round(me.progress.progress * 100)}%` }} />
              </div>
            </div>
          )}
          <div className="h-px bg-[var(--line)] my-1" />
          {items.map((i) => (
            <Link key={i.href} href={i.href} className="flex items-center gap-3 px-3 h-10 rounded-xl hover:bg-white/5 text-sm" role="menuitem">
              <i.icon size={16} className="muted" /> {i.label}
            </Link>
          ))}
          <div className="h-px bg-[var(--line)] my-1" />
          <button onClick={toggle} className="w-full flex items-center gap-3 px-3 h-10 rounded-xl hover:bg-white/5 text-sm">
            {theme === 'dark' ? <Sun size={16} className="muted" /> : <Moon size={16} className="muted" />} {t('nav.theme')}
          </button>
          {can && (
            <button onClick={() => void install()} className="w-full flex items-center gap-3 px-3 h-10 rounded-xl hover:bg-white/5 text-sm">
              <Download size={16} className="muted" /> {t('nav.install')}
            </button>
          )}
          <button onClick={() => void signOut()} className="w-full flex items-center gap-3 px-3 h-10 rounded-xl hover:bg-white/5 text-sm text-[var(--color-coral)]">
            <LogOut size={16} /> {t('nav.signOut')}
          </button>
        </div>
      )}
      </div>
    </div>
  );
}

const NAV = [
  { href: '/', label: 'nav.map' },
  { href: '/explore', label: 'nav.explore' },
  { href: '/brands', label: 'nav.companies' },
  { href: '/marketplace', label: 'nav.marketplace' },
  { href: '/clans', label: 'nav.clans' },
  { href: '/leaderboards', label: 'nav.leaderboards' },
  { href: '/business', label: 'nav.business' },
  { href: '/pricing', label: 'nav.pricing' },
];

export function SiteHeader() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[color-mix(in_oklab,var(--bg)_82%,transparent)] backdrop-blur-xl">
      <div className="mx-auto max-w-7xl px-4 h-16 flex items-center gap-6">
        <Link href="/" aria-label="FlatMeta home" className="tap shrink-0">
          <Logo />
        </Link>
        <nav className="hidden lg:flex items-center gap-1 text-sm">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={clsx('tap px-3 rounded-full transition hover:bg-white/5 whitespace-nowrap', pathname === n.href ? 'text-[var(--color-teal)]' : 'muted')}>
              {t(n.label)}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <UserMenu />
          <NavMenu className="lg:hidden" align="right" />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-[var(--line)] mt-24">
      <div className="mx-auto max-w-7xl px-4 py-10 grid gap-8 md:grid-cols-4 text-sm">
        <div className="md:col-span-2 space-y-3">
          <Logo />
          <p className="muted max-w-sm">{t('app.tagline')}. {t('footer.made')}</p>
          <p className="text-xs muted">A <a className="underline" href="https://mewebe.com" data-inline-link>MeWeBe</a> product · <a className="underline" href="https://mewebe.com/network?utm_source=flatmeta&utm_medium=footer" data-inline-link>Part of the MeWeBe network</a></p>
        </div>
        <div className="grid gap-2">
          <Link href="/explore" className="tap muted hover:text-[var(--text)]">{t('nav.explore')}</Link>
          <Link href="/leaderboards" className="tap muted hover:text-[var(--text)]">{t('nav.leaderboards')}</Link>
          <Link href="/business" className="tap muted hover:text-[var(--text)]">{t('nav.business')}</Link>
          <Link href="/pricing" className="tap muted hover:text-[var(--text)]">{t('nav.pricing')}</Link>
          <Link href="/brands" className="tap muted hover:text-[var(--text)]">Companies</Link>
          <Link href="/demo" className="tap muted hover:text-[var(--text)]">30-second demo</Link>
          <Link href="/for/local-businesses" className="tap muted hover:text-[var(--text)]">For local businesses</Link>
          <Link href="/compare/google-business-profile" className="tap muted hover:text-[var(--text)]">vs Google Business Profile</Link>
        </div>
        <div className="grid gap-2">
          <Link href="/about" className="tap muted hover:text-[var(--text)]">{t('footer.about')}</Link>
          <Link href="/dashboard/developers" className="tap muted hover:text-[var(--text)]">{t('footer.api')}</Link>
          <Link href="/legal/terms" className="tap muted hover:text-[var(--text)]">{t('footer.terms')}</Link>
          <Link href="/legal/privacy" className="tap muted hover:text-[var(--text)]">{t('footer.privacy')}</Link>
          <Link href="/legal/refunds" className="tap muted hover:text-[var(--text)]">{t('footer.refunds')}</Link>
          {FLATMETA_SOCIAL.map((s) => (
            <a key={s.url} href={s.url} rel="me noopener" target="_blank" className="tap muted hover:text-[var(--text)]">{s.label}</a>
          ))}
        </div>
      </div>
      <div className="text-center text-xs muted pb-8 px-4 space-y-1">
        <p>© {new Date().getFullYear()} FlatMeta · Map data © OpenStreetMap contributors</p>
        {/* UK trading disclosure (Companies (Trading Disclosures) Regulations 2008): the company behind FlatMeta. */}
        <p>MeWeBe Limited · Company No. 13864849 · Registered in England &amp; Wales · 167-169 Great Portland Street, Fifth Floor, London W1W 5PF</p>
      </div>
    </footer>
  );
}

export function PageShell({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <>
      <SiteHeader />
      <main className={clsx('mx-auto px-4 py-8', wide ? 'max-w-7xl' : 'max-w-6xl')}>{children}</main>
      <SiteFooter />
    </>
  );
}


