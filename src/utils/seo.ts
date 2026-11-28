import { MortgageRecord } from '../types/mortgage';
import { FloridaZipRecord, DirectoryMode } from '../types/permits';
import { formatZipCode, getPermitRecordId } from './permitFormatters';
import { getRecordId, buildMortgageeClause, sanitizeUrl } from './formatters';

/**
 * Builds rich SEO metadata, unique meta description, canonical URL, and JSON-LD
 * structured data for an individual MortgageRecord (/mortgages/:id).
 */
export function buildMortgageSeoMetadata(rec: MortgageRecord, baseUrl: string) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const lenderName = (rec.Name || 'Mortgage Lender').trim();
  const recId = getRecordId(rec);
  const canonicalUrl = `${cleanBase}/mortgages/${encodeURIComponent(recId)}`;
  const fullClauseSingleLine = [
    lenderName,
    rec.Name2?.trim(),
    rec.Address?.trim(),
    [rec.City?.trim(), rec.State?.trim(), rec.ZIP?.trim()].filter(Boolean).join(' ')
  ]
    .filter(Boolean)
    .join(', ');

  const fullClauseMultiLine = buildMortgageeClause(rec).replace(/\n/g, ', ');
  const phone = (rec.Telephone || rec.Telephone2 || '').trim();
  const fax = (rec.FAX || '').trim();
  const email = (rec.email || '').trim();
  const portalUrl = rec.Online && rec.Online.trim() ? sanitizeUrl(rec.Online) : '';

  const contactBits = [
    phone ? `Phone: ${phone}` : '',
    fax ? `FAX: ${fax}` : '',
    email ? `Email: ${email}` : '',
    portalUrl ? `Portal: ${rec.Online?.trim()}` : ''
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
        ...(rec.Name2?.trim() ? { 'alternateName': rec.Name2.trim() } : {}),
        'description': description,
        'address': {
          '@type': 'PostalAddress',
          'streetAddress': rec.Address?.trim() || '',
          'addressLocality': rec.City?.trim() || '',
          'addressRegion': rec.State?.trim() || 'FL',
          'postalCode': rec.ZIP?.trim() || '',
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
              'text': `The official mortgagee and loss payee clause for ${lenderName} is: ${fullClauseMultiLine}.`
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
      {
        '@type': 'ListItem',
        'position': 1,
        'name': 'Home',
        'item': cleanBase
      },
      {
        '@type': 'ListItem',
        'position': 2,
        'name': 'Mortgagee Clauses Directory',
        'item': `${cleanBase}/mortgages`
      },
      {
        '@type': 'ListItem',
        'position': 3,
        'name': lenderName,
        'item': canonicalUrl
      }
    ]
  };

  return {
    title,
    description,
    canonicalUrl,
    jsonLdData,
    breadcrumbLdData
  };
}

/**
 * Builds rich SEO metadata, unique meta description, canonical URL, and JSON-LD
 * structured data for an individual Florida Permit Jurisdiction (/property/:id).
 */
export function buildPermitSeoMetadata(rec: FloridaZipRecord, baseUrl: string) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const city = (rec.City || 'Florida Jurisdiction').trim();
  const county = (rec.County || 'Florida').trim();
  const zip = formatZipCode(rec.zip);
  const recId = getPermitRecordId(rec);
  const terrain = (rec.Terrain || 'B').trim();
  const canonicalUrl = `${cleanBase}/property/${encodeURIComponent(recId)}`;

  const portalBits = [
    rec.PAlink?.trim() ? `Property Appraiser: ${rec.PAlink.trim()}` : '',
    rec.PermitByCity?.trim() ? `City Permits: ${rec.PermitByCity.trim()}` : '',
    rec.PermitByCounty?.trim() ? `County Permits: ${rec.PermitByCounty.trim()}` : ''
  ].filter(Boolean);

  const title = `${city}, FL ${zip} (${county} County) Property Appraiser & Building Permits | FL InsureBase`;
  const description = `Official property appraiser folio search, municipal building permit portal, and wind terrain exposure (Terrain ${terrain}) for ${city}, FL ${zip} in ${county} County.${
    portalBits.length > 0 ? ' ' + portalBits.join(' | ') + '.' : ''
  }`;

  const sameAsLinks = [rec.PAlink, rec.PermitByCity, rec.PermitByCounty]
    .map((u) => (u && u.trim() ? sanitizeUrl(u) : ''))
    .filter(Boolean);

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
    },
    ...(sameAsLinks.length > 0 ? { 'sameAs': sameAsLinks } : {})
  };

  const breadcrumbLdData = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    'itemListElement': [
      {
        '@type': 'ListItem',
        'position': 1,
        'name': 'Home',
        'item': cleanBase
      },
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

  return {
    title,
    description,
    canonicalUrl,
    jsonLdData,
    breadcrumbLdData
  };
}

export interface DirectoryFallbackSeoOptions {
  recordCount?: number;
  searchQuery?: string;
  filterContext?: string;
}

/**
 * Generates an SEO-friendly fallback meta description for the Mortgagee, Permit,
 * and Disclaimer directory views when no individual record is selected.
 */
export function generateFallbackMetaDescription(
  activeTab: DirectoryMode,
  options?: DirectoryFallbackSeoOptions
): string {
  const count =
    typeof options?.recordCount === 'number' && options.recordCount > 0
      ? options.recordCount.toLocaleString()
      : null;
  const query = options?.searchQuery?.trim() || '';
  const filter = options?.filterContext?.trim() || '';

  if (activeTab === 'mortgages') {
    const countLabel = count ? `${count}+` : '1,090+';
    const contextSuffix = query
      ? ` Currently showing matching lender clauses for "${query}".`
      : filter
      ? ` Filtered by ${filter}.`
      : '';
    return `Free searchable mortgagee clause directory for Florida insurance agents. Instant lookup for ${countLabel} lender ISAOA/ATIMA loss payee clauses, servicing mailing addresses, escrow phone & fax numbers, and hazard insurance upload portals.${contextSuffix}`;
  }

  if (activeTab === 'property') {
    const countLabel = count ? `${count}+` : '1,360+';
    const contextSuffix = query
      ? ` Currently showing Florida property & permit jurisdictions matching "${query}".`
      : filter && filter !== 'ALL'
      ? ` Filtered by ${filter} County.`
      : '';
    return `Official Florida 67-county property appraiser folio search, municipal building permit portals, wind terrain exposure lookup (Terrain B vs Terrain C), and ${countLabel} ZIP code jurisdiction records.${contextSuffix}`;
  }

  return 'Legal disclaimer, operational verification guidelines, and directory terms of use for the FL InsureBase Florida insurance operations directory.';
}

/**
 * Builds complete fallback SEO metadata (title, fallback meta description, canonical URL,
 * CollectionPage/WebPage JSON-LD, and BreadcrumbList JSON-LD) for directory views when
 * no specific record is selected.
 */
export function buildDirectoryFallbackSeoMetadata(
  activeTab: DirectoryMode,
  baseUrl: string,
  options?: DirectoryFallbackSeoOptions
) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const description = generateFallbackMetaDescription(activeTab, options);
  const query = options?.searchQuery?.trim() || '';

  if (activeTab === 'mortgages') {
    const canonicalUrl = `${cleanBase}/mortgages`;
    const title = query
      ? `"${query}" Mortgagee Clauses & ISAOA / ATIMA Lookup | FL InsureBase`
      : 'FL InsureBase | Mortgagee Clauses & ISAOA / ATIMA Loss Payee Directory';

    return {
      title,
      description,
      canonicalUrl,
      jsonLdData: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        '@id': `${canonicalUrl}#collection`,
        'url': canonicalUrl,
        'name': title,
        'description': description,
        'isPartOf': {
          '@type': 'WebSite',
          'name': 'FL InsureBase',
          'url': cleanBase
        }
      },
      breadcrumbLdData: {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        'itemListElement': [
          { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': cleanBase },
          {
            '@type': 'ListItem',
            'position': 2,
            'name': 'Mortgagee Clauses Directory',
            'item': canonicalUrl
          }
        ]
      }
    };
  }

  if (activeTab === 'property') {
    const canonicalUrl = `${cleanBase}/property`;
    const title = query
      ? `"${query}" Florida Property Appraiser & Building Permits | FL InsureBase`
      : 'FL InsureBase | Florida County Property Appraisers, Building Permits & Wind Terrain';

    return {
      title,
      description,
      canonicalUrl,
      jsonLdData: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        '@id': `${canonicalUrl}#collection`,
        'url': canonicalUrl,
        'name': title,
        'description': description,
        'isPartOf': {
          '@type': 'WebSite',
          'name': 'FL InsureBase',
          'url': cleanBase
        }
      },
      breadcrumbLdData: {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        'itemListElement': [
          { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': cleanBase },
          {
            '@type': 'ListItem',
            'position': 2,
            'name': 'Florida Property Records',
            'item': canonicalUrl
          }
        ]
      }
    };
  }

  const canonicalUrl = `${cleanBase}/disclaimer`;
  const title = 'FL InsureBase | Legal Disclaimer & Directory Terms';

  return {
    title,
    description,
    canonicalUrl,
    jsonLdData: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': `${canonicalUrl}#webpage`,
      'url': canonicalUrl,
      'name': title,
      'description': description
    },
    breadcrumbLdData: {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      'itemListElement': [
        { '@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': cleanBase },
        {
          '@type': 'ListItem',
          'position': 2,
          'name': 'Legal Disclaimer',
          'item': canonicalUrl
        }
      ]
    }
  };
}

/**
 * Updates dynamic head meta tags, Open Graph cards, Twitter cards, canonical link,
 * robots meta rules, Schema.org JSON-LD entity data, ItemList structured data, and BreadcrumbList
 * for every individual mortgage record, permit jurisdiction, and fallback directory view.
 * Carrier views intentionally do not receive SEO indexing, canonical URLs, or JSON-LD.
 */
export function updateDynamicSeo(
  activeTab: DirectoryMode,
  selectedMortgageRecord: MortgageRecord | null,
  selectedPermitRecord: FloridaZipRecord | null,
  visibleMortgages?: MortgageRecord[],
  fallbackOptions?: DirectoryFallbackSeoOptions
) {
  if (typeof document === 'undefined') return;

  const baseUrl =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://fl-insurebase.info-dir.workers.dev';

  const cleanBase = baseUrl.replace(/\/+$/, '');

  // 1. Robots Meta Tag
  let robotsMeta = document.getElementById('seo-robots-meta');
  if (!robotsMeta) {
    robotsMeta = document.createElement('meta');
    robotsMeta.id = 'seo-robots-meta';
    robotsMeta.setAttribute('name', 'robots');
    document.head.appendChild(robotsMeta);
  }

  // Carrier views have no SEO injection
  if (activeTab === 'carriers') {
    robotsMeta.setAttribute('content', 'noindex, nofollow');
    document.title = 'FL InsureBase — Carrier Shortcuts';

    const existingJsonLd = document.getElementById('dynamic-jsonld');
    if (existingJsonLd) existingJsonLd.remove();
    const existingItemList = document.getElementById('dynamic-itemlist-jsonld');
    if (existingItemList) existingItemList.remove();
    const existingBreadcrumb = document.getElementById('dynamic-breadcrumb-jsonld');
    if (existingBreadcrumb) existingBreadcrumb.remove();
    const existingCanonical = document.querySelector('link[rel="canonical"]');
    if (existingCanonical) existingCanonical.remove();
    return;
  }

  robotsMeta.setAttribute(
    'content',
    'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'
  );

  let title = '';
  let description = '';
  let canonicalUrl = `${cleanBase}/${activeTab}`;
  let jsonLdData: any = null;
  let breadcrumbLdData: any = null;
  let itemListLdData: any = null;

  if (activeTab === 'mortgages' && selectedMortgageRecord) {
    const meta = buildMortgageSeoMetadata(selectedMortgageRecord, cleanBase);
    title = meta.title;
    description = meta.description;
    canonicalUrl = meta.canonicalUrl;
    jsonLdData = meta.jsonLdData;
    breadcrumbLdData = meta.breadcrumbLdData;
  } else if (activeTab === 'property' && selectedPermitRecord) {
    const meta = buildPermitSeoMetadata(selectedPermitRecord, cleanBase);
    title = meta.title;
    description = meta.description;
    canonicalUrl = meta.canonicalUrl;
    jsonLdData = meta.jsonLdData;
    breadcrumbLdData = meta.breadcrumbLdData;
  } else {
    const fallbackMeta = buildDirectoryFallbackSeoMetadata(activeTab, cleanBase, {
      recordCount:
        fallbackOptions?.recordCount ??
        (activeTab === 'mortgages' && Array.isArray(visibleMortgages)
          ? visibleMortgages.length
          : undefined),
      searchQuery: fallbackOptions?.searchQuery,
      filterContext: fallbackOptions?.filterContext
    });
    title = fallbackMeta.title;
    description = fallbackMeta.description;
    canonicalUrl = fallbackMeta.canonicalUrl;
    jsonLdData = fallbackMeta.jsonLdData;
    breadcrumbLdData = fallbackMeta.breadcrumbLdData;
  }

  // Build ItemList structured data for visible mortgages when on the mortgages tab
  if (activeTab === 'mortgages' && Array.isArray(visibleMortgages) && visibleMortgages.length > 0) {
    const slice = visibleMortgages.slice(0, 50);
    itemListLdData = {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      'name': 'Mortgagee Clause & ISAOA / ATIMA Loss Payee Directory',
      'description':
        'Verified mortgagee clauses, loss payee mailing addresses, escrow phone numbers, fax numbers, and hazard insurance tracking portals.',
      'numberOfItems': visibleMortgages.length,
      'itemListElement': slice.map((rec, index) => {
        const recId = getRecordId(rec);
        const recUrl = `${cleanBase}/mortgages/${encodeURIComponent(recId)}`;
        const clauseSummary = [
          rec.Name?.trim(),
          rec.Name2?.trim(),
          rec.Address?.trim(),
          [rec.City?.trim(), rec.State?.trim(), rec.ZIP?.trim()].filter(Boolean).join(' ')
        ]
          .filter(Boolean)
          .join(', ');

        return {
          '@type': 'ListItem',
          'position': index + 1,
          'url': recUrl,
          'item': {
            '@type': 'FinancialService',
            '@id': `${recUrl}#mortgagee`,
            'url': recUrl,
            'name': rec.Name || 'Mortgage Lender',
            ...(rec.Name2?.trim() ? { 'alternateName': rec.Name2.trim() } : {}),
            'description': `Mortgagee Clause: ${clauseSummary}`,
            'address': {
              '@type': 'PostalAddress',
              'streetAddress': rec.Address || '',
              'addressLocality': rec.City || '',
              'addressRegion': rec.State || 'FL',
              'postalCode': rec.ZIP || '',
              'addressCountry': 'US'
            },
            ...(rec.Telephone || rec.Telephone2
              ? { 'telephone': rec.Telephone || rec.Telephone2 }
              : {}),
            ...(rec.FAX ? { 'faxNumber': rec.FAX } : {}),
            ...(rec.email ? { 'email': rec.email } : {})
          }
        };
      })
    };
  }

  // Update Document Title
  document.title = title;

  // Helper to update or create meta tags
  const setMetaTag = (selector: string, attrName: string, attrVal: string, content: string) => {
    let el = document.querySelector(selector);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attrName, attrVal);
      document.head.appendChild(el);
    }
    el.setAttribute('content', content);
  };

  // Canonical Link
  let canonicalEl = document.querySelector('link[rel="canonical"]');
  if (!canonicalEl) {
    canonicalEl = document.createElement('link');
    canonicalEl.setAttribute('rel', 'canonical');
    document.head.appendChild(canonicalEl);
  }
  canonicalEl.setAttribute('href', canonicalUrl);

  // Set Standard Meta Tags
  setMetaTag('meta[name="description"]', 'name', 'description', description);
  setMetaTag('meta[property="og:title"]', 'property', 'og:title', title);
  setMetaTag('meta[property="og:description"]', 'property', 'og:description', description);
  setMetaTag('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
  setMetaTag('meta[name="twitter:title"]', 'name', 'twitter:title', title);
  setMetaTag('meta[name="twitter:description"]', 'name', 'twitter:description', description);

  // Dynamic JSON-LD Entity script block
  let scriptEl = document.getElementById('dynamic-jsonld');
  if (jsonLdData) {
    if (!scriptEl) {
      scriptEl = document.createElement('script');
      scriptEl.id = 'dynamic-jsonld';
      scriptEl.setAttribute('type', 'application/ld+json');
      document.head.appendChild(scriptEl);
    }
    scriptEl.textContent = JSON.stringify(jsonLdData);
  } else if (scriptEl) {
    scriptEl.remove();
  }

  // Dynamic ItemList JSON-LD script block (for all displayed mortgages on the directory page)
  let itemListScriptEl = document.getElementById('dynamic-itemlist-jsonld');
  if (itemListLdData) {
    if (!itemListScriptEl) {
      itemListScriptEl = document.createElement('script');
      itemListScriptEl.id = 'dynamic-itemlist-jsonld';
      itemListScriptEl.setAttribute('type', 'application/ld+json');
      document.head.appendChild(itemListScriptEl);
    }
    itemListScriptEl.textContent = JSON.stringify(itemListLdData);
  } else if (itemListScriptEl) {
    itemListScriptEl.remove();
  }

  // Dynamic BreadcrumbList JSON-LD script block
  let breadcrumbScriptEl = document.getElementById('dynamic-breadcrumb-jsonld');
  if (breadcrumbLdData) {
    if (!breadcrumbScriptEl) {
      breadcrumbScriptEl = document.createElement('script');
      breadcrumbScriptEl.id = 'dynamic-breadcrumb-jsonld';
      breadcrumbScriptEl.setAttribute('type', 'application/ld+json');
      document.head.appendChild(breadcrumbScriptEl);
    }
    breadcrumbScriptEl.textContent = JSON.stringify(breadcrumbLdData);
  } else if (breadcrumbScriptEl) {
    breadcrumbScriptEl.remove();
  }
}
