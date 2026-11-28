import { MongoClient, Db } from 'mongodb';
import crypto from 'node:crypto';
import { formatZipCode } from './utils/permitFormatters';
import { formatCurrentTimestamp } from './utils/formatters';
import {
  extractRecordId,
  generateRobotsTxt,
  generateSitemapXml,
  injectMortgageSeoIntoHtml,
  injectPropertySeoIntoHtml
} from './utils/serverSeo';
import {
  PendingChangeRequest,
  PendingEntityType,
  PendingChangeAction
} from './types/pendingChange';
import {
  computeRecordDiffs,
  normalizePhoneOrFax,
  normalizePortalUrl,
  getPermitDisplayName
} from './utils/missingData';
import { validateProposedRecordSafety } from './utils/profanityFilter';
import { verifyTurnstileToken } from './utils/turnstileVerify';
import { runOneTimeLucas2025Migration } from './utils/mongoMigrations';

interface Env {
  MONGODB_URI?: string;
  MONGODB_DB_NAME?: string;
  ADMIN_PASSCODE?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  VITE_TURNSTILE_SITE_KEY?: string;
  ASSETS: {
    fetch: (req: Request) => Promise<Response>;
  };
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

// Module-scoped MongoClient pool for warm Cloudflare Worker isolates
let cachedClient: MongoClient | null = null;
let cachedUri: string | null = null;
let indexesEnsured = false;
let migrationPromise: Promise<void> | null = null;

// Per-IP login rate limiter (5 failed attempts per 60s window per isolate)
const LOGIN_WINDOW_MS = 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function getClientIp(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) return false;
  return entry.count >= MAX_LOGIN_ATTEMPTS;
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedAttempts(ip: string): void {
  loginAttempts.delete(ip);
}

function sanitizeString(val: unknown, maxLen = 2000): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function sanitizeNullableString(val: unknown, maxLen = 2000): string | null {
  if (val === null || val === undefined || typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed ? trimmed : null;
}

function sanitizeUrl(val: unknown, maxLen = 500): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim().slice(0, maxLen);
  if (!trimmed) return '';
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function sanitizeNullableUrl(val: unknown, maxLen = 500): string | null {
  const cleaned = sanitizeUrl(val, maxLen);
  return cleaned ? cleaned : null;
}

function sanitizeId(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

function hashPasswordScrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPasswordScrypt(password: string, salt: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function verifyEnvPasscode(entered: string, configured: string): boolean {
  try {
    const a = Buffer.from(entered.trim(), 'utf8');
    const b = Buffer.from(configured.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function createSignedAdminToken(signingKey: string): string {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payload = `admin.${expiresAt}`;
  const sig = crypto.createHmac('sha256', signingKey).update(payload).digest('hex');
  return `${expiresAt}.${sig}`;
}

function verifySignedAdminToken(authHeader: string | null, signingKey: string | null): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !signingKey) return false;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expiresAtStr, sigHex] = parts;
  const expiresAt = Number(expiresAtStr);
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;

  const payload = `admin.${expiresAt}`;
  const expectedSig = crypto.createHmac('sha256', signingKey).update(payload).digest('hex');
  try {
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expectedSig, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

async function resolveSigningKey(db: Db | null, env: Env): Promise<string | null> {
  const envPass = (env.ADMIN_PASSCODE || '').trim();
  if (envPass) {
    return crypto.createHash('sha256').update(`env:${envPass}`).digest('hex');
  }
  if (db) {
    const doc = await db.collection('meta').findOne({ _id: 'admin_auth' as unknown as any });
    if (doc && typeof doc.hash === 'string' && doc.hash) {
      return doc.hash;
    }
  }
  return null;
}

function jsonResponse(data: unknown, status = 200, allowPublicCors = false): Response {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store, no-cache, must-revalidate',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin'
  };
  if (allowPublicCors) {
    headers['access-control-allow-origin'] = '*';
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function sanitizeMortgageDoc(body: Record<string, unknown>, id: string) {
  const updatedBy = sanitizeString(body.LastUpdatedBy, 120);
  return {
    recordId: id,
    Name: sanitizeString(body.Name, 300),
    Name2: sanitizeNullableString(body.Name2, 300),
    Address: sanitizeNullableString(body.Address, 300),
    City: sanitizeNullableString(body.City, 120),
    State: sanitizeNullableString(body.State, 40),
    ZIP: sanitizeNullableString(body.ZIP, 30),
    Telephone: sanitizeNullableString(body.Telephone, 60),
    Telephone2: sanitizeNullableString(body.Telephone2, 60),
    FAX: sanitizeNullableString(body.FAX, 60),
    email: sanitizeNullableString(body.email, 200),
    Online: sanitizeNullableUrl(body.Online, 500),
    Notes: sanitizeNullableString(body.Notes, 2000),
    LastUpdated: sanitizeString(body.LastUpdated, 40) || formatCurrentTimestamp(),
    ...(updatedBy ? { LastUpdatedBy: updatedBy } : {})
  };
}

function sanitizePermitDoc(body: Record<string, unknown>, id: string) {
  const rawZip = typeof body.zip === 'number' || typeof body.zip === 'string' ? body.zip : '';
  const updatedBy = sanitizeString(body.LastUpdatedBy, 120);
  const doc: Record<string, unknown> = {
    recordId: id,
    zip: formatZipCode(rawZip),
    City: sanitizeString(body.City, 120),
    County: sanitizeString(body.County, 120).toUpperCase(),
    State: sanitizeString(body.State || 'FL', 20).toUpperCase(),
    PAlink: sanitizeNullableUrl(body.PAlink, 500),
    PermitByCounty: sanitizeNullableUrl(body.PermitByCounty, 500),
    PermitByCity: sanitizeNullableUrl(body.PermitByCity, 500),
    Terrain: sanitizeString(body.Terrain, 10) || undefined,
    LastUpdated: sanitizeString(body.LastUpdated, 40) || formatCurrentTimestamp(),
    ...(updatedBy ? { LastUpdatedBy: updatedBy } : {})
  };
  if (typeof body.lat === 'number' && Number.isFinite(body.lat)) {
    doc.lat = body.lat;
  }
  if (typeof body.long === 'number' && Number.isFinite(body.long)) {
    doc.long = body.long;
  }
  return doc;
}

function sanitizeCarrierDoc(body: Record<string, unknown>, id: string) {
  const updatedBy = sanitizeString(body.LastUpdatedBy, 120);
  return {
    id,
    recordId: id,
    Carrier: sanitizeString(body.Carrier, 250),
    AgentPortalLogin: sanitizeUrl(body.AgentPortalLogin, 500),
    ForAgents: sanitizeString(body.ForAgents, 100),
    Payments: sanitizeUrl(body.Payments, 500),
    PublicWebsite: sanitizeUrl(body.PublicWebsite, 500),
    OtherNames: sanitizeString(body.OtherNames, 300),
    ClaimsPhone: sanitizeString(body.ClaimsPhone, 100),
    ClaimsEmail: sanitizeString(body.ClaimsEmail, 200),
    CustomerServicePhone: sanitizeString(body.CustomerServicePhone, 100),
    CustomerServiceEmail: sanitizeString(body.CustomerServiceEmail, 200),
    CC_Fee: sanitizeString(body.CC_Fee, 300),
    Notes: sanitizeString(body.Notes, 2000),
    Personal: Boolean(body.Personal),
    Commercial: Boolean(body.Commercial),
    Auto: Boolean(body.Auto),
    Home: Boolean(body.Home),
    Liability: Boolean(body.Liability),
    Health: Boolean(body.Health),
    Flood: Boolean(body.Flood),
    CitizensTakeout: Boolean(body.CitizensTakeout),
    LastUpdated: sanitizeString(body.LastUpdated, 40) || new Date().toISOString().slice(0, 10),
    ...(updatedBy ? { LastUpdatedBy: updatedBy } : {})
  };
}

function sanitizeProposedChangesForEntity(
  entityType: PendingEntityType,
  rawProposed: Record<string, any>
): Record<string, any> {
  const out: Record<string, any> = {};
  if (!rawProposed || typeof rawProposed !== 'object') return out;

  if (entityType === 'mortgage') {
    const allowedKeys = [
      'Name',
      'Name2',
      'Address',
      'City',
      'State',
      'ZIP',
      'Telephone',
      'Telephone2',
      'FAX',
      'email',
      'Online',
      'Notes'
    ];
    for (const k of allowedKeys) {
      if (k in rawProposed && rawProposed[k] !== undefined) {
        const rawVal = rawProposed[k];
        if (rawVal === null || rawVal === '') {
          out[k] = null;
          continue;
        }
        const strVal = sanitizeString(rawVal, k === 'Notes' ? 2000 : 400);
        if (!strVal) {
          out[k] = null;
        } else if (k === 'Telephone' || k === 'Telephone2' || k === 'FAX') {
          out[k] = normalizePhoneOrFax(strVal);
        } else if (k === 'Online') {
          out[k] = normalizePortalUrl(strVal);
        } else if (k === 'State') {
          out[k] = strVal.toUpperCase();
        } else {
          out[k] = strVal;
        }
      }
    }
  } else if (entityType === 'carrier') {
    const allowedKeys = [
      'Carrier',
      'OtherNames',
      'AgentPortalLogin',
      'Payments',
      'PublicWebsite',
      'ForAgents',
      'CustomerServicePhone',
      'CustomerServiceEmail',
      'ClaimsPhone',
      'ClaimsEmail',
      'CC_Fee',
      'Notes'
    ];
    for (const k of allowedKeys) {
      if (k in rawProposed && rawProposed[k] !== undefined) {
        const rawVal = rawProposed[k];
        if (rawVal === null || rawVal === '') {
          out[k] = '';
          continue;
        }
        const strVal = sanitizeString(String(rawVal), k === 'Notes' ? 2000 : 500);
        if (!strVal) {
          out[k] = '';
        } else if (k === 'AgentPortalLogin' || k === 'Payments' || k === 'PublicWebsite') {
          out[k] = normalizePortalUrl(strVal);
        } else if (k === 'ForAgents' || k === 'CustomerServicePhone' || k === 'ClaimsPhone') {
          out[k] = normalizePhoneOrFax(strVal);
        } else {
          out[k] = strVal;
        }
      }
    }
  } else {
    const allowedKeys = [
      'City',
      'County',
      'zip',
      'State',
      'Terrain',
      'PAlink',
      'PermitByCounty',
      'PermitByCity'
    ];
    for (const k of allowedKeys) {
      if (k in rawProposed && rawProposed[k] !== undefined) {
        const rawVal = rawProposed[k];
        if (rawVal === null || rawVal === '') {
          out[k] = null;
          continue;
        }
        const strVal = sanitizeString(String(rawVal), 500);
        if (!strVal) {
          out[k] = null;
        } else if (k === 'PAlink' || k === 'PermitByCounty' || k === 'PermitByCity') {
          out[k] = normalizePortalUrl(strVal);
        } else if (k === 'zip') {
          out[k] = formatZipCode(strVal);
        } else if (k === 'County' || k === 'State' || k === 'Terrain') {
          out[k] = strVal.toUpperCase();
        } else {
          out[k] = strVal;
        }
      }
    }
  }
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const baseUrl = url.origin || 'https://fl-insurebase.info-dir.workers.dev';

    const dbName = (env.MONGODB_DB_NAME || 'fl_insurebase').trim() || 'fl_insurebase';
    const uri = (env.MONGODB_URI || '').trim();

    async function withDb<T>(fn: (db: Db) => Promise<T>): Promise<T | null> {
      if (!uri) return null;
      try {
        if (!cachedClient || cachedUri !== uri) {
          if (cachedClient) {
            await cachedClient.close().catch(() => {});
          }
          cachedClient = new MongoClient(uri, {
            serverSelectionTimeoutMS: 6000,
            maxPoolSize: 2,
            maxIdleTimeMS: 30000
          });
          await cachedClient.connect();
          cachedUri = uri;
          indexesEnsured = false;
          migrationPromise = null;
        }
        const db = cachedClient.db(dbName);
        if (!indexesEnsured) {
          indexesEnsured = true;
          Promise.all([
            db.collection('mortgages').createIndex({ recordId: 1 }, { unique: true }).catch(() => {}),
            db.collection('permits').createIndex({ recordId: 1 }, { unique: true }).catch(() => {}),
            db.collection('permits').createIndex({ County: 1 }).catch(() => {}),
            db.collection('permits').createIndex({ zip: 1 }).catch(() => {}),
            db.collection('carriers').createIndex({ id: 1 }, { unique: true }).catch(() => {}),
            db.collection('carriers').createIndex({ recordId: 1 }).catch(() => {}),
            db.collection('pending_changes').createIndex({ id: 1 }, { unique: true }).catch(() => {}),
            db.collection('pending_changes').createIndex({ status: 1, submittedAt: -1 }).catch(() => {}),
            db.collection('pending_changes').createIndex({ recordId: 1, status: 1 }).catch(() => {})
          ]).catch(() => {});
        }
        if (!migrationPromise) {
          migrationPromise = runOneTimeLucas2025Migration(db)
            .then(() => undefined)
            .catch((err) => {
              migrationPromise = null;
              throw err;
            });
        }
        await migrationPromise;
        return await fn(db);
      } catch (err) {
        if (cachedClient) {
          await cachedClient.close().catch(() => {});
        }
        cachedClient = null;
        cachedUri = null;
        indexesEnsured = false;
        migrationPromise = null;
        throw err;
      }
    }

    // 1. SEO: Dynamic /robots.txt
    if (request.method === 'GET' && path === '/robots.txt') {
      return new Response(generateRobotsTxt(baseUrl), {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600'
        }
      });
    }

    // 2. SEO: Dynamic /sitemap.xml containing every individual mortgage & Florida property record
    if (request.method === 'GET' && path === '/sitemap.xml') {
      let mortgageIds: string[] = [];
      let permitIds: string[] = [];
      try {
        const ids = await withDb(async (db) => {
          const [mortgages, permits] = await Promise.all([
            db.collection('mortgages').find({}, { projection: { recordId: 1, _id: 1 } }).toArray(),
            db.collection('permits').find({}, { projection: { recordId: 1, _id: 1 } }).toArray()
          ]);
          return {
            mortgageIds: mortgages.map((m) => extractRecordId(m)).filter(Boolean),
            permitIds: permits.map((p) => extractRecordId(p)).filter(Boolean)
          };
        });
        if (ids) {
          mortgageIds = ids.mortgageIds;
          permitIds = ids.permitIds;
        }
      } catch {
        // Fallback to base URLs if DB is unreachable
      }

      const xml = generateSitemapXml(baseUrl, mortgageIds, permitIds);
      return new Response(xml, {
        status: 200,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600, s-maxage=3600'
        }
      });
    }

    // 3. Edge SSR SEO Injection for Individual Mortgage & Property URLs (/mortgages/:id and /property/:id)
    if (request.method === 'GET' && !path.startsWith('/api/')) {
      const mortgageMatch = path.match(/^\/mortgages\/([^/]+)\/?$/);
      const propertyMatch = path.match(/^\/property\/([^/]+)\/?$/);

      if (mortgageMatch || propertyMatch) {
        const rawId = decodeURIComponent((mortgageMatch ? mortgageMatch[1] : propertyMatch![1]).trim());
        if (rawId && !rawId.includes('.')) {
          try {
            const indexReq = new Request(new URL('/', request.url).toString(), {
              method: 'GET',
              headers: request.headers
            });
            const [assetRes, record] = await Promise.all([
              env.ASSETS.fetch(indexReq),
              withDb(async (db) => {
                const col = mortgageMatch ? 'mortgages' : 'permits';
                return await db.collection(col).findOne({ recordId: rawId });
              }).catch(() => null)
            ]);

            if (assetRes.ok && record) {
              const rawHtml = await assetRes.text();
              const enrichedHtml = mortgageMatch
                ? injectMortgageSeoIntoHtml(rawHtml, record, rawId, baseUrl)
                : injectPropertySeoIntoHtml(rawHtml, record, rawId, baseUrl);

              const headers = new Headers(assetRes.headers);
              headers.set('Content-Type', 'text/html; charset=utf-8');
              headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
              return new Response(enrichedHtml, {
                status: 200,
                headers
              });
            }
            return assetRes;
          } catch {
            // Fall through to standard ASSETS fetch
          }
        }
      }

      return env.ASSETS.fetch(request);
    }

    if (!path.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    try {
      if (path === '/api/auth/status' && request.method === 'GET') {
        const envPass = (env.ADMIN_PASSCODE || '').trim();
        let dbClaimed = false;
        let dbConnected = false;
        if (uri) {
          try {
            await withDb(async (db) => {
              dbConnected = true;
              const doc = await db.collection('meta').findOne({ _id: 'admin_auth' as unknown as any });
              dbClaimed = Boolean(doc && doc.hash && doc.salt);
            });
          } catch {
            dbConnected = false;
          }
        }
        const turnstileSiteKey = (
          env.TURNSTILE_SITE_KEY ||
          env.VITE_TURNSTILE_SITE_KEY ||
          ''
        ).trim();
        return jsonResponse({
          configured: Boolean(envPass || dbClaimed),
          dbConnected,
          dbName,
          turnstileSiteKey
        });
      }

      if (path === '/api/auth/setup' && request.method === 'POST') {
        const clientIp = getClientIp(request);
        if (isRateLimited(clientIp)) {
          return jsonResponse(
            { error: 'Too many authentication attempts. Please wait 60 seconds and try again.' },
            429
          );
        }

        if ((env.ADMIN_PASSCODE || '').trim()) {
          return jsonResponse({ error: 'Admin passcode is already configured.' }, 403);
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const passcode = sanitizeString(body.passcode, 128);
        if (!passcode || passcode.length < 4) {
          return jsonResponse({ error: 'Passcode must be at least 4 characters.' }, 400);
        }
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = hashPasswordScrypt(passcode, salt);

        const saved = await withDb(async (db) => {
          const existing = await db.collection('meta').findOne({ _id: 'admin_auth' as unknown as any });
          if (existing && existing.hash) return false;
          await db.collection('meta').updateOne(
            { _id: 'admin_auth' as unknown as any },
            { $set: { salt, hash, updatedAt: new Date().toISOString() } },
            { upsert: true }
          );
          return true;
        });

        if (saved === false) {
          return jsonResponse({ error: 'Admin passcode has already been claimed.' }, 403);
        }
        clearFailedAttempts(clientIp);
        const token = createSignedAdminToken(hash);
        return jsonResponse({ token, configured: true });
      }

      if (path === '/api/auth/login' && request.method === 'POST') {
        const clientIp = getClientIp(request);
        if (isRateLimited(clientIp)) {
          return jsonResponse(
            { error: 'Too many failed login attempts. Please wait 60 seconds and try again.' },
            429
          );
        }

        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const passcode = sanitizeString(body.passcode, 128);
        const envPass = (env.ADMIN_PASSCODE || '').trim();
        let valid = false;
        let signingKey: string | null = null;

        if (envPass) {
          valid = verifyEnvPasscode(passcode, envPass);
          signingKey = crypto.createHash('sha256').update(`env:${envPass}`).digest('hex');
        } else {
          await withDb(async (db) => {
            const doc = await db.collection('meta').findOne({ _id: 'admin_auth' as unknown as any });
            if (doc && typeof doc.salt === 'string' && typeof doc.hash === 'string') {
              valid = verifyPasswordScrypt(passcode, doc.salt, doc.hash);
              signingKey = doc.hash;
            }
          });
        }
        if (!valid || !signingKey) {
          recordFailedAttempt(clientIp);
          return jsonResponse({ error: 'Invalid admin passcode.' }, 401);
        }
        clearFailedAttempts(clientIp);
        const token = createSignedAdminToken(signingKey);
        return jsonResponse({ token });
      }

      if (path === '/api/auth/logout' && request.method === 'POST') {
        return jsonResponse({ ok: true });
      }

      if (path === '/api/records' && request.method === 'GET') {
        if (!uri) {
          return jsonResponse(
            { error: 'MongoDB is not configured.', dbConnected: false },
            503,
            true
          );
        }
        const data = await withDb(async (db) => {
          const [rawMortgages, rawPermits, rawCarriers] = await Promise.all([
            db.collection('mortgages').find({}).toArray(),
            db.collection('permits').find({}).toArray(),
            db.collection('carriers').find({}).toArray()
          ]);
          return {
            source: 'mongodb',
            dbConnected: true,
            dbName,
            mortgages: rawMortgages.map((doc) => ({ ...doc, _id: { $oid: String(doc.recordId || doc._id) } })),
            permits: rawPermits.map((doc) => ({ ...doc, _id: { $oid: String(doc.recordId || doc._id) } })),
            carriers: rawCarriers.map((doc) => ({ ...doc, id: String(doc.id || doc.recordId || doc._id) }))
          };
        });
        if (!data) {
          return jsonResponse({ error: 'Database unavailable', dbConnected: false }, 503, true);
        }
        return jsonResponse(data, 200, true);
      }

      if (path === '/api/pending-changes' && request.method === 'GET') {
        if (!uri) {
          return jsonResponse({ error: 'MongoDB is not configured.' }, 503);
        }
        const statusFilter = sanitizeString(url.searchParams.get('status'), 30);
        const entityFilter = sanitizeString(url.searchParams.get('entityType'), 30);
        const recordIdFilter = sanitizeId(url.searchParams.get('recordId'));
        const authHeader = request.headers.get('authorization');

        const result = await withDb(async (db) => {
          const signingKey = await resolveSigningKey(db, env);
          const isAdminCaller = verifySignedAdminToken(authHeader, signingKey);

          // Unauthenticated callers may only check pending status for a specific recordId
          if (!isAdminCaller) {
            if (!recordIdFilter) {
              return { unauthorized: true as const };
            }
            const docs = await db
              .collection('pending_changes')
              .find(
                { recordId: recordIdFilter, status: 'pending' },
                {
                  projection: {
                    id: 1,
                    entityType: 1,
                    action: 1,
                    status: 1,
                    recordId: 1,
                    entityName: 1,
                    submittedAt: 1,
                    diffs: 1
                  }
                }
              )
              .sort({ submittedAt: -1 })
              .limit(20)
              .toArray();

            return {
              items: docs.map((d) => {
                const { _id, ...rest } = d;
                return { ...rest, id: String(d.id || _id) };
              })
            };
          }

          const query: Record<string, any> = {};
          if (statusFilter && statusFilter !== 'all') query.status = statusFilter;
          if (entityFilter && entityFilter !== 'all') query.entityType = entityFilter;
          if (recordIdFilter) query.recordId = recordIdFilter;

          const docs = await db
            .collection('pending_changes')
            .find(query)
            .sort({ submittedAt: -1 })
            .limit(300)
            .toArray();

          return {
            items: docs.map((d) => {
              const { _id, ...rest } = d;
              return { ...rest, id: String(d.id || _id) };
            })
          };
        });

        if (!result) {
          return jsonResponse({ error: 'Database unavailable' }, 503);
        }
        if ('unauthorized' in result && result.unauthorized) {
          return jsonResponse({ error: 'Unauthorized. Admin session required.' }, 401);
        }
        return jsonResponse({ ok: true, items: result.items || [] });
      }

      if (path === '/api/pending-changes' && request.method === 'POST') {
        if (!uri) {
          return jsonResponse({ error: 'MongoDB is not configured.' }, 503);
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, any>;
        const entityType: PendingEntityType =
          body.entityType === 'permit'
            ? 'permit'
            : body.entityType === 'carrier'
            ? 'carrier'
            : 'mortgage';
        const action: PendingChangeAction =
          body.action === 'create' ? 'create' : 'update';
        const rawRecordId = sanitizeId(body.recordId);
        const recordId =
          action === 'update'
            ? rawRecordId
            : rawRecordId || crypto.randomBytes(12).toString('hex');

        if (action === 'update' && !recordId) {
          return jsonResponse({ error: 'A valid target recordId is required for record updates.' }, 400);
        }

        const createRes = await withDb(async (db) => {
          let liveCurrentRecord: Record<string, any> | null = null;
          if (action === 'update' && recordId) {
            const colName =
              entityType === 'mortgage'
                ? 'mortgages'
                : entityType === 'carrier'
                ? 'carriers'
                : 'permits';
            const doc =
              entityType === 'carrier'
                ? await db.collection(colName).findOne({ $or: [{ id: recordId }, { recordId }] })
                : await db.collection(colName).findOne({ recordId });
            if (doc) {
              liveCurrentRecord = doc as Record<string, any>;
            } else if (body.currentRecord && typeof body.currentRecord === 'object') {
              liveCurrentRecord = body.currentRecord;
            }
          }

          const cleanProposed = sanitizeProposedChangesForEntity(
            entityType,
            body.proposedChanges || {}
          );

          const turnstileToken = body.turnstileToken;
          const remoteIp = request.headers.get('cf-connecting-ip') || undefined;
          const turnstileCheck = await verifyTurnstileToken(
            turnstileToken,
            remoteIp,
            env.TURNSTILE_SECRET_KEY,
            { isProduction: true }
          );
          if (!turnstileCheck.success) {
            return {
              noOp: true,
              error: turnstileCheck.error || 'Cloudflare Turnstile verification failed.'
            };
          }

          const safetyRes = validateProposedRecordSafety(
            cleanProposed,
            body.submitterName,
            body.sourceReference
          );
          if (!safetyRes.isClean) {
            return {
              noOp: true,
              error: safetyRes.error || 'Inappropriate or spam text detected.'
            };
          }

          const diffs = computeRecordDiffs(entityType, liveCurrentRecord, cleanProposed);
          if (diffs.length === 0) {
            return {
              noOp: true,
              error:
                'No changes detected. Please enter at least one new or modified field value before submitting.'
            };
          }

          const fallbackName =
            entityType === 'mortgage'
              ? sanitizeString(cleanProposed.Name || liveCurrentRecord?.Name || 'Mortgage Lender', 250)
              : entityType === 'carrier'
              ? sanitizeString(cleanProposed.Carrier || liveCurrentRecord?.Carrier || 'Insurance Carrier', 250)
              : getPermitDisplayName((cleanProposed.City ? cleanProposed : liveCurrentRecord) as any);

          const entityName = sanitizeString(body.entityName, 250) || fallbackName;
          const id = crypto.randomBytes(10).toString('hex');
          const submittedAt = formatCurrentTimestamp();

          const newRequest: PendingChangeRequest = {
            id,
            entityType,
            action,
            status: 'pending',
            recordId,
            entityName,
            targetField: sanitizeString(body.targetField, 60) || undefined,
            currentRecord: liveCurrentRecord,
            proposedChanges: cleanProposed,
            diffs,
            submitterName: sanitizeString(body.submitterName, 120) || undefined,
            sourceReference: sanitizeString(body.sourceReference, 300) || undefined,
            submittedAt
          };

          await db.collection('pending_changes').insertOne({
            _id: id as unknown as any,
            ...newRequest
          });

          return { ok: true, request: newRequest };
        });

        if (!createRes) {
          return jsonResponse({ error: 'Database unavailable' }, 503);
        }
        if ('noOp' in createRes && createRes.noOp) {
          return jsonResponse({ error: createRes.error }, 400);
        }
        return jsonResponse(createRes, 201);
      }

      // All mutation routes require stateless HMAC-verified admin token
      const authHeader = request.headers.get('authorization');
      if (!uri) {
        return jsonResponse({ error: 'MongoDB is not configured.' }, 503);
      }

      const mutationResult = await withDb(async (db) => {
        const signingKey = await resolveSigningKey(db, env);
        if (!verifySignedAdminToken(authHeader, signingKey)) {
          return { unauthorized: true };
        }

        if (path === '/api/mortgages/batch' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as Record<string, any>;
          const rawRecords = Array.isArray(body.records) ? body.records : [];
          const mode = body.mode === 'replace' ? 'replace' : 'merge';
          const bulkOps: any[] = [];
          const incomingIds: string[] = [];

          for (const item of rawRecords) {
            if (!item || typeof item !== 'object') continue;
            const rawId = item.recordId || (item._id && item._id.$oid) || item._id || item.id;
            const id = sanitizeId(String(rawId || '')) || crypto.randomBytes(12).toString('hex');
            const clean = sanitizeMortgageDoc(item, id);
            if (!clean.Name) continue;
            incomingIds.push(id);
            bulkOps.push({
              updateOne: {
                filter: { recordId: id },
                update: { $set: clean },
                upsert: true
              }
            });
          }

          if (mode === 'replace' && incomingIds.length > 0) {
            await db.collection('mortgages').deleteMany({ recordId: { $nin: incomingIds } });
          }
          if (bulkOps.length > 0) {
            await db.collection('mortgages').bulkWrite(bulkOps, { ordered: false });
          }
          return { data: { ok: true, count: bulkOps.length } };
        }

        if (path.startsWith('/api/mortgages')) {
          const idFromUrl = sanitizeId(path.split('/')[3] || '');
          if (request.method === 'DELETE' && idFromUrl) {
            await db.collection('mortgages').deleteOne({ recordId: idFromUrl });
            return { data: { ok: true } };
          }
          const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          const id = idFromUrl || sanitizeId(body.recordId || body.id) || crypto.randomBytes(12).toString('hex');
          const clean = sanitizeMortgageDoc(body, id);
          await db.collection('mortgages').updateOne({ recordId: id }, { $set: clean }, { upsert: true });
          return { data: { ok: true, record: { ...clean, _id: { $oid: id } } } };
        }

        if (path === '/api/permits/batch' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as Record<string, any>;
          const rawRecords = Array.isArray(body.records) ? body.records : [];
          const mode = body.mode === 'replace' ? 'replace' : 'merge';
          const bulkOps: any[] = [];
          const incomingIds: string[] = [];

          for (const item of rawRecords) {
            if (!item || typeof item !== 'object') continue;
            const rawId = item.recordId || (item._id && item._id.$oid) || item._id || item.id;
            const id = sanitizeId(String(rawId || '')) || crypto.randomBytes(12).toString('hex');
            const clean = sanitizePermitDoc(item, id);
            if (!clean.zip && !clean.City) continue;
            incomingIds.push(id);
            bulkOps.push({
              updateOne: {
                filter: { recordId: id },
                update: { $set: clean },
                upsert: true
              }
            });
          }

          if (mode === 'replace' && incomingIds.length > 0) {
            await db.collection('permits').deleteMany({ recordId: { $nin: incomingIds } });
          }
          if (bulkOps.length > 0) {
            await db.collection('permits').bulkWrite(bulkOps, { ordered: false });
          }
          return { data: { ok: true, count: bulkOps.length } };
        }

        if (path === '/api/permits/bulk-links' && request.method === 'POST') {
          const options = (await request.json().catch(() => ({}))) as Record<string, any>;
          const normCity = sanitizeString(options.targetCity, 120).toUpperCase();
          const normCounty = sanitizeString(options.targetCounty, 120).toUpperCase();
          const zipsSet = new Set(
            (Array.isArray(options.customZips) ? options.customZips : []).map((z: any) => formatZipCode(z))
          );
          const idsSet =
            Array.isArray(options.selectedRecordIds) && options.selectedRecordIds.length > 0
              ? new Set(options.selectedRecordIds.map((id: any) => sanitizeId(id)))
              : null;

          const permitFilter: Record<string, any> = {};
          if (idsSet && idsSet.size > 0) {
            permitFilter.recordId = { $in: Array.from(idsSet) };
          } else if (options.scope === 'county' && normCounty) {
            permitFilter.County = normCounty;
          } else if (options.scope === 'city_and_county' && normCounty) {
            permitFilter.County = normCounty;
          } else if (options.scope === 'zips' && zipsSet.size > 0) {
            permitFilter.zip = { $in: Array.from(zipsSet) };
          }

          const allPermits = await db
            .collection('permits')
            .find(permitFilter, {
              projection: {
                recordId: 1,
                City: 1,
                County: 1,
                zip: 1,
                PAlink: 1,
                PermitByCounty: 1,
                PermitByCity: 1
              }
            })
            .toArray();
          const bulkOps: any[] = [];
          const now = formatCurrentTimestamp();
          for (const rec of allPermits) {
            const recId = String(rec.recordId || rec._id);
            if (idsSet && !idsSet.has(recId)) continue;
            const recCity = String(rec.City || '').trim().toUpperCase();
            const recCounty = String(rec.County || '').trim().toUpperCase();
            const recZip = formatZipCode(rec.zip);

            let matches = false;
            if (options.scope === 'city') matches = normCity ? recCity === normCity : false;
            else if (options.scope === 'county') matches = normCounty ? recCounty === normCounty : false;
            else if (options.scope === 'city_and_county')
              matches = (normCity ? recCity === normCity : true) && (normCounty ? recCounty === normCounty : true);
            else if (options.scope === 'zips') matches = zipsSet.has(recZip);
            else if (options.scope === 'filtered') matches = idsSet ? idsSet.has(recId) : true;
            if (!matches) continue;

            const updates: Record<string, any> = {};
            if (options.updatePaLink && (!options.onlyIfEmpty || !rec.PAlink)) {
              updates.PAlink = sanitizeNullableUrl(options.newPaLink, 500);
            }
            if (options.updateCountyPermitLink && (!options.onlyIfEmpty || !rec.PermitByCounty)) {
              updates.PermitByCounty = sanitizeNullableUrl(options.newCountyPermitLink, 500);
            }
            if (options.updateCityPermitLink && (!options.onlyIfEmpty || !rec.PermitByCity)) {
              updates.PermitByCity = sanitizeNullableUrl(options.newCityPermitLink, 500);
            }
            if (Object.keys(updates).length > 0) {
              updates.LastUpdated = now;
              updates.LastUpdatedBy = 'Admin';
              bulkOps.push({ updateOne: { filter: { recordId: recId }, update: { $set: updates } } });
            }
          }
          if (bulkOps.length > 0) {
            await db.collection('permits').bulkWrite(bulkOps, { ordered: false });
          }
          return { data: { ok: true, updatedCount: bulkOps.length } };
        }

        if (path.startsWith('/api/permits')) {
          const idFromUrl = sanitizeId(path.split('/')[3] || '');
          if (request.method === 'DELETE' && idFromUrl) {
            await db.collection('permits').deleteOne({ recordId: idFromUrl });
            return { data: { ok: true } };
          }
          const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          const id = idFromUrl || sanitizeId(body.recordId || body.id) || crypto.randomBytes(12).toString('hex');
          const clean = sanitizePermitDoc(body, id);
          await db.collection('permits').updateOne({ recordId: id }, { $set: clean }, { upsert: true });
          return { data: { ok: true, record: { ...clean, _id: { $oid: id } } } };
        }

        if (path.startsWith('/api/carriers')) {
          const idFromUrl = sanitizeId(path.split('/')[3] || '');
          if (request.method === 'DELETE' && idFromUrl) {
            await db.collection('carriers').deleteOne({ id: idFromUrl });
            return { data: { ok: true } };
          }
          const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          const id = idFromUrl || sanitizeId(body.id) || crypto.randomBytes(8).toString('hex');
          const clean = sanitizeCarrierDoc(body, id);
          await db.collection('carriers').updateOne({ id }, { $set: clean }, { upsert: true });
          return { data: { ok: true, record: clean } };
        }

        const approveMatch = path.match(/^\/api\/pending-changes\/([^/]+)\/approve\/?$/);
        if (approveMatch && request.method === 'POST') {
          const reqId = sanitizeId(approveMatch[1]);
          const body = (await request.json().catch(() => ({}))) as Record<string, any>;
          const approvedFields: string[] | null = Array.isArray(body.approvedFields)
            ? body.approvedFields.map((f: unknown) => sanitizeString(f, 60)).filter(Boolean)
            : null;
          const reviewNote = sanitizeString(body.reviewNote, 500) || undefined;
          const now = formatCurrentTimestamp();

          const found = await db.collection('pending_changes').findOne({ id: reqId });
          if (!found) {
            return { notFound: true };
          }
          const { _id: rawPendingId, ...restPending } = found;
          const pendingDoc: PendingChangeRequest = {
            ...(restPending as unknown as PendingChangeRequest),
            id: String(found.id || rawPendingId)
          };

          const changesToApply: Record<string, any> = {};
          const sourceChanges = pendingDoc.proposedChanges || {};
          for (const key of Object.keys(sourceChanges)) {
            if (!approvedFields || approvedFields.includes(key)) {
              changesToApply[key] = sourceChanges[key];
            }
          }

          const targetRecordId =
            sanitizeId(pendingDoc.recordId) || crypto.randomBytes(12).toString('hex');
          const colName =
            pendingDoc.entityType === 'mortgage'
              ? 'mortgages'
              : pendingDoc.entityType === 'carrier'
              ? 'carriers'
              : 'permits';

          const existing =
            pendingDoc.entityType === 'carrier'
              ? await db.collection(colName).findOne({ $or: [{ id: targetRecordId }, { recordId: targetRecordId }] })
              : await db.collection(colName).findOne({ recordId: targetRecordId });
          const existingLiveRecord = existing || pendingDoc.currentRecord || {};

          const approvedBy = sanitizeString(pendingDoc.submitterName, 120) || 'Contributor';
          const mergedRaw = {
            ...existingLiveRecord,
            ...changesToApply,
            recordId: targetRecordId,
            LastUpdated: now,
            LastUpdatedBy: approvedBy
          };

          const cleanDoc =
            pendingDoc.entityType === 'mortgage'
              ? sanitizeMortgageDoc(mergedRaw, targetRecordId)
              : pendingDoc.entityType === 'carrier'
              ? sanitizeCarrierDoc(mergedRaw, targetRecordId)
              : sanitizePermitDoc(mergedRaw, targetRecordId);

          if (pendingDoc.entityType === 'carrier') {
            await db.collection(colName).updateOne(
              { id: targetRecordId },
              { $set: cleanDoc },
              { upsert: true }
            );
          } else {
            await db.collection(colName).updateOne(
              { recordId: targetRecordId },
              { $set: cleanDoc },
              { upsert: true }
            );
          }

          await db.collection('pending_changes').updateOne(
            { id: reqId },
            {
              $set: {
                status: 'approved',
                reviewedAt: now,
                ...(reviewNote ? { reviewNote } : {})
              }
            }
          );

          const updatedRequest: PendingChangeRequest = {
            ...pendingDoc,
            status: 'approved',
            reviewedAt: now,
            ...(reviewNote ? { reviewNote } : {})
          };

          return {
            data: {
              ok: true,
              updatedRecord:
                pendingDoc.entityType === 'carrier'
                  ? cleanDoc
                  : { ...cleanDoc, _id: { $oid: targetRecordId } },
              request: updatedRequest
            }
          };
        }

        const rejectMatch = path.match(/^\/api\/pending-changes\/([^/]+)\/reject\/?$/);
        if (rejectMatch && request.method === 'POST') {
          const reqId = sanitizeId(rejectMatch[1]);
          const body = (await request.json().catch(() => ({}))) as Record<string, any>;
          const reviewNote = sanitizeString(body.reviewNote, 500) || undefined;
          const now = formatCurrentTimestamp();

          const found = await db.collection('pending_changes').findOne({ id: reqId });
          if (!found) {
            return { notFound: true };
          }
          await db.collection('pending_changes').updateOne(
            { id: reqId },
            {
              $set: {
                status: 'rejected',
                reviewedAt: now,
                ...(reviewNote ? { reviewNote } : {})
              }
            }
          );
          const { _id: rawPendingId, ...restPending } = found;
          const updatedRequest: PendingChangeRequest = {
            ...(restPending as unknown as PendingChangeRequest),
            id: String(found.id || rawPendingId),
            status: 'rejected',
            reviewedAt: now,
            ...(reviewNote ? { reviewNote } : {})
          };

          return { data: { ok: true, request: updatedRequest } };
        }

        return { notFound: true };
      });

      if (!mutationResult) {
        return jsonResponse({ error: 'Database unavailable' }, 503);
      }
      if ('unauthorized' in mutationResult && mutationResult.unauthorized) {
        return jsonResponse({ error: 'Unauthorized. Valid Admin session required.' }, 401);
      }
      if ('notFound' in mutationResult && mutationResult.notFound) {
        return jsonResponse({ error: 'Not found' }, 404);
      }
      return jsonResponse(mutationResult.data);
    } catch (err) {
      console.error('Worker API error:', err instanceof Error ? err.message : 'Unknown error');
      return jsonResponse({ error: 'Internal server error' }, 500);
    }
  }
};
