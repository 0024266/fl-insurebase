import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { MongoClient } from 'mongodb';

function getMortgageId(record: any): string {
  if (!record) return '';
  if (typeof record.recordId === 'string' && record.recordId.trim()) return record.recordId.trim();
  if (typeof record._id === 'string') return record._id;
  if (record._id && typeof record._id === 'object' && '$oid' in record._id) {
    return record._id.$oid;
  }
  return '';
}

function getPermitId(record: any): string {
  if (!record) return '';
  if (typeof record.recordId === 'string' && record.recordId.trim()) return record.recordId.trim();
  if (typeof record._id === 'object' && record._id !== null && '$oid' in record._id) {
    return record._id.$oid;
  }
  if (typeof record._id === 'string') return record._id;
  return String(record.zip || '');
}

async function loadLiveRecordsFromMongo(baseUrl: string): Promise<{
  mortgages: any[];
  permits: any[];
  source: string;
}> {
  const uri = (process.env.MONGODB_URI || '').trim();
  const dbName = (process.env.MONGODB_DB_NAME || 'fl_insurebase').trim() || 'fl_insurebase';

  if (uri) {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 6000 });
    try {
      await client.connect();
      const db = client.db(dbName);
      const [mortgages, permits] = await Promise.all([
        db.collection('mortgages').find({}, { projection: { recordId: 1, _id: 1 } }).toArray(),
        db.collection('permits').find({}, { projection: { recordId: 1, _id: 1, zip: 1 } }).toArray()
      ]);
      return { mortgages, permits, source: `mongodb:${dbName}` };
    } catch (err) {
      console.warn(
        'Direct MongoDB sitemap fetch failed, trying live API:',
        err instanceof Error ? err.message : 'Unknown error'
      );
    } finally {
      await client.close().catch(() => {});
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`${baseUrl}/api/records`, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as {
        source?: string;
        mortgages?: any[];
        permits?: any[];
      };
      if (data && data.source === 'mongodb') {
        return {
          mortgages: Array.isArray(data.mortgages) ? data.mortgages : [],
          permits: Array.isArray(data.permits) ? data.permits : [],
          source: 'live-api-mongodb'
        };
      }
    }
  } catch {
    // Offline build fallback: runtime Worker / Express serves dynamic /sitemap.xml straight from MongoDB
  }

  return { mortgages: [], permits: [], source: 'base-urls-only' };
}

async function generateSitemap() {
  const baseUrl = (process.env.SITE_URL || 'https://fl-insurebase.info-dir.workers.dev').replace(/\/$/, '');
  const today = new Date().toISOString().split('T')[0];

  const { mortgages, permits, source } = await loadLiveRecordsFromMongo(baseUrl);

  const urls: string[] = [
    `  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>`,
    `  <url>
    <loc>${baseUrl}/mortgages</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>`,
    `  <url>
    <loc>${baseUrl}/property</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.8</priority>
  </url>`
  ];

  const seenMortgages = new Set<string>();
  for (const record of mortgages) {
    const id = getMortgageId(record);
    if (id && !seenMortgages.has(id)) {
      seenMortgages.add(id);
      urls.push(`  <url>
    <loc>${baseUrl}/mortgages/${encodeURIComponent(id)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>`);
    }
  }

  const seenPermits = new Set<string>();
  for (const record of permits) {
    const id = getPermitId(record);
    if (id && !seenPermits.has(id)) {
      seenPermits.add(id);
      urls.push(`  <url>
    <loc>${baseUrl}/property/${encodeURIComponent(id)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`);
    }
  }

  const xmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;

  const publicSitemapPath = path.resolve('public/sitemap.xml');
  fs.writeFileSync(publicSitemapPath, xmlContent, 'utf8');
  console.log(`Generated public/sitemap.xml with ${urls.length} URLs (source: ${source}).`);

  const distDir = path.resolve('dist');
  if (fs.existsSync(distDir)) {
    const distSitemapPath = path.resolve('dist/sitemap.xml');
    fs.writeFileSync(distSitemapPath, xmlContent, 'utf8');
    console.log(`Generated dist/sitemap.xml with ${urls.length} URLs (source: ${source}).`);
  }
}

generateSitemap().catch((err) => {
  console.error('Sitemap generation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
