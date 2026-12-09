import { describe, expect, it } from 'vitest';
import { HOME_TITLE, withSocial } from '../../src/lib/seo';

// Site fixes 9 Dec 2026 (fix 2, carried over from 7 Dec): share tags follow the page's own title, description and canonical.
describe('withSocial', () => {
  it('copies the title (with the layout suffix), description and canonical into Open Graph and Twitter', () => {
    const m = withSocial({ title: 'Pricing', description: 'Plans and land.', alternates: { canonical: '/pricing' } });
    expect(m.openGraph).toMatchObject({ title: 'Pricing · FlatMeta', description: 'Plans and land.', url: '/pricing', siteName: 'FlatMeta' });
    expect(m.twitter).toMatchObject({ card: 'summary_large_image', title: 'Pricing · FlatMeta', description: 'Plans and land.' });
    expect(m.title).toBe('Pricing');
  });
  it('uses an absolute title as is, keeps page-set fields, and falls back to the home title', () => {
    const m = withSocial({ title: { absolute: 'FlatMeta for business' }, description: 'd', alternates: { canonical: 'https://x.test/business' }, openGraph: { locale: 'en' } });
    expect(m.openGraph).toMatchObject({ title: 'FlatMeta for business', url: 'https://x.test/business', locale: 'en' });
    const home = withSocial({ alternates: { canonical: '/' } });
    expect(home.openGraph).toMatchObject({ title: HOME_TITLE, url: '/' });
    expect((home.openGraph as { description?: string }).description).toBeTruthy();
  });
});
