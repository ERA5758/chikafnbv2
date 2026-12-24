import { MetadataRoute } from 'next';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import { siteUrl } from '@/lib/site-url';

// This is a dynamic sitemap. It's generated on-demand when a search engine requests it.
// It fetches all active store catalogs and creates a sitemap entry for each.
// See: https://nextjs.org/docs/app/api-reference/file-conventions/sitemap

// Subdomain resmi fnb.era5758.biz.id; env lama vercel.app
// (termasuk fallback lama chika-pos) dipetakan ke subdomain baru.
const URL = siteUrl();

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    // Sitemap tidak boleh membuat build/deploy gagal ketika Firebase
    // Admin belum terkonfigurasi; dalam keadaan itu hanya halaman
    // statis yang dicantumkan.
    let storesSnapshot;
    try {
        const { db } = getFirebaseAdmin();
        storesSnapshot = await db.collection('stores').get();
    } catch (error) {
        console.warn('Sitemap: Firebase Admin tidak tersedia, hanya halaman statis.', error);
        storesSnapshot = { docs: [] };
    }
    
    const storeUrls = storesSnapshot.docs
        .map(doc => {
            const store = doc.data();
            const now = new Date();
            const expiryDate = store.catalogSubscriptionExpiry ? new Date(store.catalogSubscriptionExpiry) : null;
            
            // 2. Filter for stores that have an active catalog subscription and a valid slug
            if (store.catalogSlug && expiryDate && expiryDate > now) {
                return {
                    url: `${URL}/katalog/${store.catalogSlug}`,
                    lastModified: store.updatedAt ? new Date(store.updatedAt) : new Date(),
                    changeFrequency: 'weekly' as const,
                    priority: 0.8,
                };
            }
            return null;
        })
        .filter(Boolean) as MetadataRoute.Sitemap;

    // 3. Add static pages to the sitemap
    const staticPages: MetadataRoute.Sitemap = [
        {
            url: URL,
            lastModified: new Date(),
            changeFrequency: 'monthly',
            priority: 1,
        },
        {
            url: `${URL}/login`,
            lastModified: new Date(),
            changeFrequency: 'monthly',
            priority: 0.5,
        },
        {
            url: `${URL}/register`,
            lastModified: new Date(),
            changeFrequency: 'yearly',
            priority: 0.5,
        }
    ];

    // 4. Combine static pages with dynamic store catalog pages
    return [...staticPages, ...storeUrls];
}
