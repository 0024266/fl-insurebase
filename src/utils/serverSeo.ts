/**
 * Server & Cloudflare Worker Edge SEO helper for FL InsureBase.
 * Pure TypeScript with zero browser DOM dependencies so it runs identically
 * in Cloudflare Workers (src/worker.ts) and Node/Express (server.ts).
 */

export function escapeHtml(str: string | null | undefined): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function extractRecordId(rec: Record<string, any>): string {
  if (!rec) return '';
  if (typeof rec.recordId === 'string' && rec.recordId.trim()) return rec.recordId.trim();
  if (typeof rec._id === 'string' && rec._id.trim()) return rec._id.trim();
  if (rec._id && typeof rec._id === 'object') {
    if (typeof rec._id.$oid === 'string') return rec._id.$oid;
    if (typeof rec._id.toString === 'function') {
      const s = rec._id.toString();
      if (s && s !== '[object Object]') return s;
    }
  }
  return '';
}

export function generateRobotsTxt(baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return [
    'User-agent: *',
    'Allow: /',
    'Allow: /mortgages',
    'Allow: /mortgages/',
    'Allow: /property',
    'Allow: /property/',
    'Disallow: /carriers',
    'Disallow: /api/',
    '',
    `Sitemap: ${cleanBase}/sitemap.xml`,
    ''
  ].join('\n');
}

export function generateSitemapXml(
  baseUrl: string,
  mortgageIds: string[],
  permitIds: string[]
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const today = new Date().toISOString().slice(0, 10);

  const urls: string[] = [
    `  <url><loc>${escapeHtml(cleanBase)}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    `  <url><loc>${escapeHtml(cleanBase)}/mortgages</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.95</priority></url>`,
    `  <url><loc>${escapeHtml(cleanBase)}/property</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.9</priority></url>`
  ];

  const seenMortgages = new Set<string>();
  for (const id of mortgageIds) {
    if (!id || seenMortgages.has(id)) continue;
    seenMortgages.add(id);
    urls.push(
      `  <url><loc>${escapeHtml(cleanBase)}/mortgages/${escapeHtml(encodeURIComponent(id))}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.85</priority></url>`
    );
  }

  const seenPermits = new Set<string>();
  for (const id of permitIds) {
    if (!id || seenPermits.has(id)) continue;
    seenPermits.add(id);
    urls.push(
      `  <url><loc>${escapeHtml(cleanBase)}/property/${escapeHtml(encodeURIComponent(id))}</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.75</priority></url>`
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>'
  ].join('\n');
}

function replaceHeadTags(
  html: string,
  opts: {
    title: string;
    description: string;
    canonicalUrl: string;
    jsonLdData: Record<string, any>;
    breadcrumbLdData: Record<string, any>;
    ssrArticleHtml: string;
  }
): string {
  const safeTitle = escapeHtml(opts.title);
  const safeDesc = escapeHtml(opts.description);
  const safeCanonical = escapeHtml(opts.canonicalUrl);

  let out = html;

  // Replace <title>
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);

  // Replace meta description
  out = out.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${safeDesc}" />`
  );

  // Replace canonical link
  if (/<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i.test(out)) {
    out = out.replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
      `<link rel="canonical" href="${safeCanonical}" />`
    );
  } else {
    out = out.replace('</head>', `  <link rel="canonical" href="${safeCanonical}" />\n  </head>`);
  }

  // Replace OpenGraph & Twitter tags
  out = out.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:title" content="${safeTitle}" />`
  );
  out = out.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:description" content="${safeDesc}" />`
  );
  out = out.replace(
    /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:url" content="${safeCanonical}" />`
  );
  out = out.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:title" content="${safeTitle}" />`
  );
  out = out.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:description" content="${safeDesc}" />`
  );

  // Inject dynamic JSON-LD scripts before </head>
  const jsonLdScripts = [
    `<script id="dynamic-jsonld" type="application/ld+json">${JSON.stringify(opts.jsonLdData)}</script>`,
    `<script id="dynamic-breadcrumb-jsonld" type="application/ld+json">${JSON.stringify(opts.breadcrumbLdData)}</script>`
  ].join('\n    ');

  out = out.replace('</head>', `    ${jsonLdScripts}\n  </head>`);

  // Inject pre-rendered semantic record HTML into #seo-ssr-record
  out = out.replace(
    '<div id="seo-ssr-record" class="sr-only"></div>',
    `<div id="seo-ssr-record" class="sr-only">${opts.ssrArticleHtml}</div>`
  );

  return out;
}

export function injectMortgageSeoIntoHtml(
  html: string,
  rec: Record<string, any>,
  recId: string,
  baseUrl: string
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const lenderName = String(rec.Name || 'Mortgage Lender').trim();
  const name2 = String(rec.Name2 || '').trim();
  const address = String(rec.Address || '').trim();
  const city = String(rec.City || '').trim();
  const state = String(rec.State || 'FL').trim();
  const zip = String(rec.ZIP || '').trim();
  const phone = String(rec.Telephone || rec.Telephone2 || '').trim();
  const fax = String(rec.FAX || '').trim();
  const email = String(rec.email || '').trim();
  const rawPortal = String(rec.Online || '').trim();
  const portalUrl = rawPortal
    ? /^https?:\/\//i.test(rawPortal)
      ? rawPortal
      : `https://${rawPortal}`
    : '';

  const canonicalUrl = `${cleanBase}/mortgages/${encodeURIComponent(recId)}`;
  const fullClauseSingleLine = [
    lenderName,
    name2,
    address,
    [city, state, zip].filter(Boolean).join(' ')
  ]
    .filter(Boolean)
    .join(', ');

  const contactBits = [
    phone ? `Phone: ${phone}` : '',
    fax ? `FAX: ${fax}` : '',
    email ? `Email: ${email}` : '',
    rawPortal ? `Portal: ${rawPortal}` : ''
  ].filter(Boolean);

  const title = `${lenderName} Mortgagee Clause & ISAOA / ATIMA Address | FL InsureBase`;
  const description = `Official mortgagee clause for ${lenderName}: ${fullClauseSingleLine}.${
    contactBits.length > 0 ? ' ' + contactBits.join(' | ') + '.' : ''
  } Copy verified ISAOA/ATIMA loss payee address & hazard insurance department contact info.`;

  const jsonLdData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'FinancialService',
        '@id': `${canonicalUrl}#mortgagee`,
        'url': canonicalUrl,
        'name': lenderName,
        ...(name2 ? { 'alternateName': name2 } : {}),
        'description': description,
        'address': {
          '@type': 'PostalAddress',
          'streetAddress': address,
          'addressLocality': city,
          'addressRegion': state || 'FL',
          'postalCode': zip,
          'addressCountry': 'US'
        },
        ...(phone ? { 'telephone': phone } : {}),
        ...(fax ? { 'faxNumber': fax } : {}),
        ...(email ? { 'email': email } : {}),
        ...(portalUrl ? { 'sameAs': [portalUrl] } : {})
      },
      {
        '@type': 'FAQPage',
        '@id': `${canonicalUrl}#faq`,
        'mainEntity': [
          {
            '@type': 'Question',
            'name': `What is the mortgagee clause (ISAOA/ATIMA address) for ${lenderName}?`,
            'acceptedAnswer': {
              '@type': 'Answer',
              'text': `The official mortgagee and loss payee clause for ${lenderName} is: ${fullClauseSingleLine}.`
            }
          },
          {
            '@type': 'Question',
            'name': `How do I send proof of hazard insurance or contact the escrow department for ${lenderName}?`,
            'acceptedAnswer': {
              '@type': 'Answer',
              'text': `${lenderName} insurance and escrow servicing details — Mailing Address: ${fullClauseSingleLine}${
                phone ? `, Phone: ${phone}` : ''
              }${fax ? `, FAX: ${fax}` : ''}${email ? `, Email: ${email}` : ''}${
                portalUrl ? `, Online Insurance Portal: ${portalUrl}` : ''
              }.`
            }
          }
        ]
      }
    ]
  };

  const breadcrumbLdData = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    'itemListElement': [
      { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': cleanBase },
      {
        '@type': 'ListItem',
        'position': 2,
        'name': 'Mortgagee Clauses Directory',
        'item': `${cleanBase}/mortgages`
      },
      { '@type': 'ListItem', 'position': 3, 'name': lenderName, 'item': canonicalUrl }
    ]
  };

  const ssrArticleHtml = `<article itemscope itemtype="https://schema.org/FinancialService">
      <h1 itemprop="name">${escapeHtml(lenderName)} Mortgagee Clause &amp; ISAOA / ATIMA Address</h1>
      ${name2 ? `<p itemprop="alternateName">${escapeHtml(name2)}</p>` : ''}
      <p itemprop="description">${escapeHtml(description)}</p>
      <div itemprop="address" itemscope itemtype="https://schema.org/PostalAddress">
        <span itemprop="streetAddress">${escapeHtml(address)}</span>,
        <span itemprop="addressLocality">${escapeHtml(city)}</span>,
        <span itemprop="addressRegion">${escapeHtml(state)}</span>
        <span itemprop="postalCode">${escapeHtml(zip)}</span>
      </div>
      ${phone ? `<p>Phone: <span itemprop="telephone">${escapeHtml(phone)}</span></p>` : ''}
      ${fax ? `<p>FAX: <span itemprop="faxNumber">${escapeHtml(fax)}</span></p>` : ''}
      ${email ? `<p>Email: <span itemprop="email">${escapeHtml(email)}</span></p>` : ''}
      ${portalUrl ? `<p>Portal: <a itemprop="url" href="${escapeHtml(portalUrl)}">${escapeHtml(rawPortal)}</a></p>` : ''}
    </article>`;

  return replaceHeadTags(html, {
    title,
    description,
    canonicalUrl,
    jsonLdData,
    breadcrumbLdData,
    ssrArticleHtml
  });
}

export function injectPropertySeoIntoHtml(
  html: string,
  rec: Record<string, any>,
  recId: string,
  baseUrl: string
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const city = String(rec.City || 'Florida Jurisdiction').trim();
  const county = String(rec.County || '').trim();
  const zip = String(rec.zip || '').trim().padStart(5, '0');
  const terrain = String(rec.Terrain || 'B').trim();
  const paLink = String(rec.PAlink || '').trim();
  const permitCity = String(rec.PermitByCity || '').trim();
  const permitCounty = String(rec.PermitByCounty || '').trim();

  const canonicalUrl = `${cleanBase}/property/${encodeURIComponent(recId)}`;
  const title = `${city}, FL ${zip} (${county} County) Property Appraiser & Building Permits | FL InsureBase`;
  const description = `Official property appraiser folio search, municipal building permit portal, wind terrain category (${terrain}), and jurisdiction lookup for ${city}, FL ${zip} (${county} County).`;

  const jsonLdData = {
    '@context': 'https://schema.org',
    '@type': 'GovernmentOrganization',
    '@id': `${canonicalUrl}#jurisdiction`,
    'url': canonicalUrl,
    'name': `${city} (${county} County) Building Department & Property Appraiser`,
    'description': description,
    'address': {
      '@type': 'PostalAddress',
      'addressLocality': city,
      'addressRegion': 'FL',
      'postalCode': zip,
      'addressCountry': 'US'
    }
  };

  const breadcrumbLdData = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    'itemListElement': [
      { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': cleanBase },
      {
        '@type': 'ListItem',
        'position': 2,
        'name': 'Florida Property Records',
        'item': `${cleanBase}/property`
      },
      {
        '@type': 'ListItem',
        'position': 3,
        'name': `${city}, FL ${zip} (${county} County)`,
        'item': canonicalUrl
      }
    ]
  };

  const ssrArticleHtml = `<article itemscope itemtype="https://schema.org/GovernmentOrganization">
      <h1 itemprop="name">${escapeHtml(city)}, FL ${escapeHtml(zip)} (${escapeHtml(county)} County) Property Appraiser &amp; Building Permits</h1>
      <p itemprop="description">${escapeHtml(description)}</p>
      ${paLink ? `<p>Property Appraiser: <a href="${escapeHtml(paLink)}">${escapeHtml(paLink)}</a></p>` : ''}
      ${permitCity ? `<p>City Building Permits: <a href="${escapeHtml(permitCity)}">${escapeHtml(permitCity)}</a></p>` : ''}
      ${permitCounty ? `<p>County Building Permits: <a href="${escapeHtml(permitCounty)}">${escapeHtml(permitCounty)}</a></p>` : ''}
    </article>`;

  return replaceHeadTags(html, {
    title,
    description,
    canonicalUrl,
    jsonLdData,
    breadcrumbLdData,
    ssrArticleHtml
  });
}
