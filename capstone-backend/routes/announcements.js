const express = require('express');
const router = express.Router();
const { createRateLimiter } = require('../utils/rateLimit');
const announcementWriteRateLimit = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 40,
    key: (req) => req.auth?.email || 'admin'
});
const prisma = require('../utils/prisma');
const requireRole = require('../middleware/requireRole');

const announcementSseClients = new Map();

function ensureAnnouncementsSchema() {
    // Schema prerequisites are installed once by the serialized startup migration.
    // Keep this compatibility hook non-blocking for callers that still await it.
    return Promise.resolve();
}

function mulberry32(seed) {
    let t = seed >>> 0;
    return function next() {
        t += 0x6D2B79F5;
        let x = Math.imul(t ^ (t >>> 15), 1 | t);
        x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}

function daySeed() {
    const d = new Date();
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    return (y * 10000 + m * 100 + day) >>> 0;
}

function safeUrl(raw) {
    try {
        const u = new URL(String(raw || '').trim());
        if (u.protocol !== 'https:') return null;
        return u;
    } catch (_) {
        return null;
    }
}

const LIVE_NEWS_RSS_SOURCES = [
    {
        id: 'who-news',
        category: 'Global Health',
        label: 'WHO',
        sourceName: 'World Health Organization',
        url: 'https://www.who.int/rss-feeds/news-english.xml'
    }
];

const PHILHEALTH_NEWS_URL = 'https://www.philhealth.gov.ph/news/';
const PHILHEALTH_SOURCE = {
    id: 'philhealth-news',
    category: 'Philippine Health',
    label: 'PhilHealth',
    sourceName: 'PhilHealth'
};

const LIVE_NEWS_KEYWORDS = [
    'health',
    'hospital',
    'medical',
    'medicine',
    'doctor',
    'nurse',
    'patient',
    'doh',
    'disease',
    'vaccine',
    'vaccination',
    'virus',
    'clinic',
    'care',
    'wellness',
    'mental health',
    'emergency'
];

const LIVE_NEWS_MIN_RELEVANCE = 2;

const LIVE_NEWS_CACHE_MS = 10 * 60 * 1000;
const NEWS_IMAGE_CACHE_SECONDS = 60 * 60 * 6;
let liveNewsCache = {
    fetchedAt: 0,
    items: []
};

function decodeXmlEntities(value) {
    return String(value || '')
        .replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&nbsp;/g, ' ')
        .replace(/&ldquo;|&rdquo;/gi, '"')
        .replace(/&lsquo;|&rsquo;/gi, "'")
        .replace(/&ndash;/gi, '–')
        .replace(/&mdash;/gi, '—')
        .replace(/&hellip;/gi, '…')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(parseInt(num, 10)));
}

function stripHtml(value) {
    // Some RSS feeds encode the whole HTML fragment, so decode before and
    // after removing tags to avoid leaking <p> or entity text to the UI.
    return decodeXmlEntities(decodeXmlEntities(String(value || ''))
        .replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
}

const OFFICIAL_NEWS_HOSTS = new Set([
    'who.int', 'www.who.int', 'philhealth.gov.ph', 'www.philhealth.gov.ph'
]);

function isOfficialNewsUrl(raw) {
    const url = safeUrl(raw);
    if (!url || !OFFICIAL_NEWS_HOSTS.has(url.hostname.toLowerCase())) return false;
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();
    if (host === 'who.int' || host === 'www.who.int') {
        return path.startsWith('/news-room/') || path.startsWith('/news/') || path.startsWith('/philippines/news/');
    }
    return path === '/news/' || path.startsWith('/news/up/article/');
}

function compactSummary(value, max = 360) {
    const clean = stripHtml(value);
    if (clean.length <= max) return clean;
    const clipped = clean.slice(0, max + 1);
    const boundary = clipped.lastIndexOf(' ');
    return `${clipped.slice(0, boundary > max * 0.7 ? boundary : max).trim()}…`;
}

function slugify(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
}

function extractTag(block, tagName) {
    const match = block.match(new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)</${tagName}>`, 'i'));
    return match ? match[1] : '';
}

function extractAttr(block, tagName, attrName) {
    const match = String(block || '').match(
        new RegExp(`<${tagName}\\b[^>]*\\s${attrName}=(?:"([^"]+)"|'([^']+)')[^>]*\\/?>`, 'i')
    );
    return decodeXmlEntities(match?.[1] || match?.[2] || '').trim();
}

function firstValidImageUrl(...candidates) {
    for (const candidate of candidates) {
        const url = safeUrl(candidate);
        if (url) return url.toString();
    }
    return '';
}

const OFFICIAL_NEWS_IMAGE_HOSTS = new Set([
    ...OFFICIAL_NEWS_HOSTS,
    'cdn.who.int'
]);

function isOfficialNewsImageUrl(raw) {
    const url = safeUrl(raw);
    return Boolean(url && OFFICIAL_NEWS_IMAGE_HOSTS.has(url.hostname.toLowerCase()));
}

function extractImageFromHtml(value) {
    const match = String(value || '').match(/<img\b[^>]*\ssrc=(?:"([^"]+)"|'([^']+)')[^>]*>/i);
    return decodeXmlEntities(match?.[1] || match?.[2] || '').trim();
}

function parsePubDate(value) {
    const parsed = new Date(String(value || '').trim());
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function scoreHealthRelevance(text) {
    const haystack = String(text || '').toLowerCase();
    return LIVE_NEWS_KEYWORDS.reduce((score, keyword) => (haystack.includes(keyword) ? score + 1 : score), 0);
}

function parseRssItems(xml, source) {
    const itemBlocks = String(xml || '').match(/<item\b[\s\S]*?<\/item>/gi) || [];
    return itemBlocks
        .map((block, index) => {
            const title = stripHtml(extractTag(block, 'title'));
            const description = extractTag(block, 'description');
            const contentEncoded = extractTag(block, 'content:encoded');
            const summary = compactSummary(description || contentEncoded);
            const link = decodeXmlEntities(extractTag(block, 'link')).trim();
            const url = safeUrl(link);
            if (!title || !url || !isOfficialNewsUrl(url.toString())) return null;

            const imageUrl = firstValidImageUrl(
                extractAttr(block, 'media:content', 'url'),
                extractAttr(block, 'media:thumbnail', 'url'),
                extractAttr(block, 'enclosure', 'url'),
                extractImageFromHtml(contentEncoded),
                extractImageFromHtml(description)
            );
            const publishedAt = parsePubDate(extractTag(block, 'pubDate'));

            const relevanceScore = scoreHealthRelevance(`${title} ${summary}`);
            if (relevanceScore < LIVE_NEWS_MIN_RELEVANCE) return null;

            return {
                id: `${source.id}-${slugify(title) || index}`,
                category: source.category,
                label: source.label,
                source: source.sourceName,
                title,
                summary: summary || `Read the full report from ${source.sourceName}.`,
                url: url.toString(),
                imageUrl,
                publishedAt,
                relevanceScore
            };
        })
        .filter(Boolean);
}

async function fetchRssSource(source) {
    const res = await fetch(source.url, {
        headers: {
            Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
            'User-Agent': 'PascualingaNewsBot/1.0'
        }
    });
    if (!res.ok) {
        throw new Error(`Failed to load ${source.sourceName}: ${res.status}`);
    }

    const xml = await res.text();
    const items = parseRssItems(xml, source);
    return Promise.all(items.slice(0, 6).map(async (item) => {
        if (item.imageUrl) return item;
        try {
            const articleResponse = await fetch(item.url, {
                headers: { Accept: 'text/html,*/*;q=0.8', 'User-Agent': 'PascualingaNewsBot/1.0' }
            });
            return articleResponse.ok ? enrichOfficialArticleImage(item, await articleResponse.text()) : item;
        } catch (_) { return item; }
    }));
}

function enrichOfficialArticleImage(item, html) {
    const metaTags = String(html || '').match(/<meta\b[^>]*>/gi) || [];
    for (const tag of metaTags) {
        const key = tag.match(/(?:property|name)=(?:"([^"]+)"|'([^']+)')/i);
        if (!/^(?:og:image|twitter:image(?::src)?)$/i.test(key?.[1] || key?.[2] || '')) continue;
        const content = tag.match(/content=(?:"([^"]+)"|'([^']+)')/i);
        const candidate = decodeXmlEntities(content?.[1] || content?.[2] || '').trim();
        try {
            const imageUrl = firstValidImageUrl(new URL(candidate, item.url).toString());
            if (imageUrl) return { ...item, imageUrl };
        } catch (_) {}
    }
    return item;
}

function parsePhilHealthDate(value) {
    const match = String(value || '').trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (!match) return null;
    const parsed = new Date(`${match[3]}-${match[1]}-${match[2]}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function parsePhilHealthListing(html, limit = 6) {
    const matches = [...String(html || '').matchAll(
        /<span>\s*(\d{2}-\d{2}-\d{4})\s*<\/span>\s*<a\s+href=(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi
    )];
    return matches.map((match, index) => {
        const url = safeUrl(new URL(match[2] || match[3], PHILHEALTH_NEWS_URL).toString());
        const title = stripHtml(match[4]);
        if (!url || !title || !isOfficialNewsUrl(url.toString())) return null;
        return {
            id: `${PHILHEALTH_SOURCE.id}-${slugify(title) || index}`,
            category: PHILHEALTH_SOURCE.category,
            label: PHILHEALTH_SOURCE.label,
            source: PHILHEALTH_SOURCE.sourceName,
            title,
            summary: `Read the full official update from ${PHILHEALTH_SOURCE.sourceName}.`,
            url: url.toString(),
            imageUrl: '',
            publishedAt: parsePhilHealthDate(match[1]),
            relevanceScore: scoreHealthRelevance(title)
        };
    }).filter(Boolean).slice(0, Math.max(1, limit));
}

function enrichPhilHealthArticle(item, html) {
    const title = stripHtml(extractTag(html, 'title')) || item.title;
    const imageMatch = String(html || '').match(
        /<img\b(?=[^>]*\bclass=(?:"[^"]*\bpic_pos\b[^"]*"|'[^']*\bpic_pos\b[^']*'))[^>]*\bsrc=(?:"([^"]+)"|'([^']+)')[^>]*>/i
    );
    const imageCandidate = decodeXmlEntities(imageMatch?.[1] || imageMatch?.[2] || '').trim();
    let imageUrl = '';
    try { imageUrl = firstValidImageUrl(new URL(imageCandidate, item.url).toString()); } catch (_) {}

    const contentMatch = String(html || '').match(/<div\s+id=(?:"news_con"|'news_con')[^>]*>([\s\S]*?)<hr\b/i);
    const paragraphs = contentMatch
        ? [...contentMatch[1].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((match) => stripHtml(match[1])).filter(Boolean)
        : [];
    return { ...item, title, summary: compactSummary(paragraphs[0] || item.summary), imageUrl };
}

async function fetchPhilHealthNews(limit = 6) {
    const listingResponse = await fetch(PHILHEALTH_NEWS_URL, {
        headers: { Accept: 'text/html,*/*;q=0.8', 'User-Agent': 'PascualingaNewsBot/1.0' }
    });
    if (!listingResponse.ok) throw new Error(`Failed to load PhilHealth news: ${listingResponse.status}`);
    const listed = parsePhilHealthListing(await listingResponse.text(), limit);
    return Promise.all(listed.map(async (item) => {
        try {
            const response = await fetch(item.url, {
                headers: { Accept: 'text/html,*/*;q=0.8', 'User-Agent': 'PascualingaNewsBot/1.0' }
            });
            return response.ok ? enrichPhilHealthArticle(item, await response.text()) : item;
        } catch (_) { return item; }
    }));
}

function fallbackLiveNews() {
    return [
        {
            id: 'official-philhealth-partnership-2026', category: 'Philippine Health', label: 'PhilHealth', source: 'PhilHealth',
            title: 'PhilHealth and St. Luke’s formalize landmark health-care partnership',
            summary: 'Official PhilHealth update on expanding access to quality health care through a new institutional partnership.',
            url: 'https://www.philhealth.gov.ph/news/up/article/2026/news_6a8e8005e1b93.php', imageUrl: 'https://www.philhealth.gov.ph/news/images/PR-2026-22.png', publishedAt: '2026-08-25T00:00:00.000Z'
        },
        {
            id: 'official-philhealth-leadership-2026', category: 'Philippine Health', label: 'PhilHealth', source: 'PhilHealth',
            title: 'PhilHealth’s new President and CEO vows to accelerate national health gains',
            summary: 'Official leadership update outlining continuity and acceleration of PhilHealth programs under the national health agenda.',
            url: 'https://www.philhealth.gov.ph/news/up/article/2026/news_6a8bd5523ff79.php', imageUrl: 'https://www.philhealth.gov.ph/news/images/PR-2026-21.png', publishedAt: '2026-08-20T00:00:00.000Z'
        },
        {
            id: 'official-philhealth-gamot-2026', category: 'Philippine Health', label: 'PhilHealth', source: 'PhilHealth',
            title: 'PhilHealth launches GAMOT in Zamboanga Sibugay',
            summary: 'The official GAMOT program update explains expanded access to essential outpatient medicines for eligible members.',
            url: 'https://www.philhealth.gov.ph/news/up/article/2026/news_6a2634094e2bd.php', imageUrl: 'https://www.philhealth.gov.ph/news/images/PROXI-PR2026-004.jpg', publishedAt: '2026-06-04T00:00:00.000Z'
        },
        {
            id: 'official-who-obesity-guidelines-2026', category: 'Global Health', label: 'WHO', source: 'World Health Organization',
            title: 'WHO issues first global guidelines on child and adolescent obesity',
            summary: 'New evidence-based guidance supports timely, people-centred obesity care for children and adolescents.',
            url: 'https://www.who.int/news/item/07-10-2026-who-issues-first-global-guidelines-on-child-and-adolescent-obesity', imageUrl: '', publishedAt: '2026-10-07T00:00:00.000Z'
        },
        {
            id: 'official-who-pregnancy-hypertension-2026', category: 'Global Health', label: 'WHO', source: 'World Health Organization',
            title: 'Global roadmap targets hypertension in pregnancy',
            summary: 'WHO and partners launched a roadmap to reduce maternal and newborn deaths linked to hypertensive disorders of pregnancy.',
            url: 'https://www.who.int/news/item/08-10-2026-new-global-roadmap-launched-to-tackle-hypertension-in-pregnancy-a-leading-cause-of-maternal-and-newborn-deaths', imageUrl: '', publishedAt: '2026-10-08T00:00:00.000Z'
        },
        {
            id: 'official-who-global-headlines', category: 'Global Health', label: 'WHO', source: 'World Health Organization',
            title: 'Latest global health headlines from WHO',
            summary: 'Read current official updates spanning mental health, infectious disease, maternal care, nutrition, and health systems.',
            url: 'https://www.who.int/news-room/headlines', imageUrl: '', publishedAt: null
        }
    ];
}

function selectBalancedNews(items, limit) {
    const target = Math.max(1, Math.min(6, Number(limit) || 3));
    const local = [];
    const international = [];
    for (const item of Array.isArray(items) ? items : []) {
        const host = safeUrl(item?.url)?.hostname?.toLowerCase() || '';
        if (host === 'philhealth.gov.ph' || host === 'www.philhealth.gov.ph') local.push(item);
        else international.push(item);
    }
    const selected = [];
    while (selected.length < target && (local.length || international.length)) {
        if (local.length) selected.push(local.shift());
        if (selected.length < target && international.length) selected.push(international.shift());
    }
    return selected.slice(0, target);
}

async function getLiveNews(limit) {
    const target = Math.max(1, Math.min(6, Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : 3));
    const now = Date.now();
    if (liveNewsCache.items.length && now - liveNewsCache.fetchedAt < LIVE_NEWS_CACHE_MS) {
        return liveNewsCache.items.slice(0, target);
    }

    const settled = await Promise.allSettled([
        ...LIVE_NEWS_RSS_SOURCES.map((source) => fetchRssSource(source)),
        fetchPhilHealthNews(target)
    ]);
    const combined = settled
        .filter((result) => result.status === 'fulfilled')
        .flatMap((result) => result.value);

    const seenUrls = new Set();
    const deduped = [];
    for (const item of combined) {
        const key = String(item.url || '').toLowerCase();
        if (!key || seenUrls.has(key)) continue;
        seenUrls.add(key);
        deduped.push(item);
    }

    deduped.sort((a, b) => {
        const aTime = a.publishedAt ? Date.parse(a.publishedAt) : 0;
        const bTime = b.publishedAt ? Date.parse(b.publishedAt) : 0;
        if (bTime !== aTime) return bTime - aTime;
        if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
        return String(a.title || '').localeCompare(String(b.title || ''));
    });

    const trustedFallback = await Promise.all(fallbackLiveNews().map(async (item) => {
        if (item.imageUrl) return item;
        try {
            const response = await fetch(item.url, {
                headers: { Accept: 'text/html,*/*;q=0.8', 'User-Agent': 'PascualingaNewsBot/1.0' }
            });
            return response.ok ? enrichOfficialArticleImage(item, await response.text()) : item;
        } catch (_) { return item; }
    }));
    const merged = [...deduped, ...trustedFallback].filter((item, index, items) => {
        const key = String(item.url || '').toLowerCase();
        return isOfficialNewsUrl(item.url) && key && items.findIndex((candidate) => String(candidate.url || '').toLowerCase() === key) === index;
    });
    merged.sort((a, b) => (Date.parse(b.publishedAt || '') || 0) - (Date.parse(a.publishedAt || '') || 0));
    const finalItems = selectBalancedNews(merged, target)
        .map(({ relevanceScore, ...item }) => item);

    liveNewsCache = {
        fetchedAt: now,
        items: finalItems
    };
    return finalItems;
}

const PH_NEWS_POOL = [
    {
        id: 'philhealth-news',
        category: 'PhilHealth',
        label: 'Health Financing PH',
        title: 'PhilHealth News and Advisories',
        summary: 'Latest official updates, announcements, and advisories from PhilHealth for members and providers.',
        url: 'https://www.philhealth.gov.ph/news/'
    },
    {
        id: 'philhealth-konsulta',
        category: 'PhilHealth',
        label: 'Primary Care PH',
        title: 'Konsulta Program Updates',
        summary: 'Guidance and updates about PhilHealth’s Konsulta package and primary care benefit services.',
        url: 'https://www.philhealth.gov.ph/benefits/konsulta/'
    },
    {
        id: 'fda-advisories',
        category: 'FDA Philippines',
        label: 'Drug Safety PH',
        title: 'FDA Advisories',
        summary: 'Public health warnings and regulatory advisories from the Philippine Food and Drug Administration.',
        url: 'https://www.fda.gov.ph/advisories/'
    },
    {
        id: 'fda-general-advisories',
        category: 'FDA Philippines',
        label: 'Health Advisory PH',
        title: 'FDA General Advisories',
        summary: 'Official advisories and announcements related to public health and regulatory actions.',
        url: 'https://www.fda.gov.ph/category/general-advisories/'
    },
    {
        id: 'doh-home',
        category: 'DOH Philippines',
        label: 'Public Health PH',
        title: 'Department of Health Updates',
        summary: 'Official updates, health advisories, and public announcements from the Department of Health (Philippines).',
        url: 'https://doh.gov.ph/'
    },
    {
        id: 'doh-ncov',
        category: 'DOH Philippines',
        label: 'Health Advisory PH',
        title: 'DOH Health Advisories & Policies',
        summary: 'Official policies and advisories related to public health from the DOH Philippines website.',
        url: 'https://doh.gov.ph/2019-nCov'
    },
    {
        id: 'dost-health',
        category: 'DOST Philippines',
        label: 'Science & Health PH',
        title: 'DOST Science and Technology Updates',
        summary: 'National science and technology updates that often include health innovations and public programs.',
        url: 'https://www.dost.gov.ph/'
    }
];

function pickDailyNews(limit) {
    const allowedHosts = new Set(['philhealth.gov.ph', 'www.philhealth.gov.ph', 'fda.gov.ph', 'www.fda.gov.ph', 'doh.gov.ph', 'www.doh.gov.ph', 'dost.gov.ph', 'www.dost.gov.ph']);
    const pool = PH_NEWS_POOL.filter((n) => {
        const u = safeUrl(n.url);
        if (!u) return false;
        const host = String(u.hostname || '').toLowerCase();
        return allowedHosts.has(host);
    });

    const target = Math.max(1, Math.min(6, Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : 3));
    const rng = mulberry32(daySeed());
    const arr = pool.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
    return arr.slice(0, Math.min(target, arr.length));
}

function roleToBucket(role) {
    const r = String(role || '').trim().toLowerCase();
    if (r === 'doctor') return 'doctor';
    if (r === 'nurse') return 'nurse';
    if (r === 'patient') return 'patient';
    if (r === 'admin') return 'admin';
    return 'staff';
}

function normalizeTarget(target) {
    const t = String(target || 'all').trim().toLowerCase();
    return t || 'all';
}

function shouldDeliverToBucket(target, bucket) {
    const t = normalizeTarget(target);
    if (t === 'all') return true;
    return t === String(bucket || '').toLowerCase();
}

function sseWrite(res, event, data) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function broadcastAnnouncement(announcementRow) {
    if (!announcementRow) return;
    const payload = {
        ...announcementRow,
        id: announcementRow.id != null ? String(announcementRow.id) : undefined,
        createdAt: announcementRow.created_at || announcementRow.createdAt || null,
        expiresAt: announcementRow.expires_at || announcementRow.expiresAt || null
    };

    for (const client of announcementSseClients.values()) {
        if (!client || !client.res) continue;
        if (!shouldDeliverToBucket(payload.target, client.bucket)) continue;
        try {
            sseWrite(client.res, 'announcement', payload);
        } catch (_) {}
    }
}

// @route   GET api/announcements
// @desc    Get all announcements
router.get('/', requireRole(['admin', 'nurse', 'doctor', 'pharmacist', 'staff', 'cashier', 'doctor_secretary', 'medtech', 'radiographer', 'ecg_operator', 'physical_therapist', 'patient']), async (req, res) => {
    try {
        await ensureAnnouncementsSchema();
        const includeExpired = String(req.query.includeExpired || '').toLowerCase() === 'true';
        const announcements = includeExpired
            ? await prisma.$queryRaw`
                SELECT id, title, content, priority, target, author, pinned, expires_at, created_at
                FROM announcements
                ORDER BY pinned DESC, created_at DESC
              `
            : await prisma.$queryRaw`
                SELECT id, title, content, priority, target, author, pinned, expires_at, created_at
                FROM announcements
                WHERE (expires_at IS NULL OR expires_at > NOW())
                ORDER BY pinned DESC, created_at DESC
              `;

        const serialized = (Array.isArray(announcements) ? announcements : []).map((ann) => ({
            ...ann,
            id: ann.id != null ? ann.id.toString() : undefined,
            createdAt: ann.created_at,
            expiresAt: ann.expires_at
        }));
        
        res.json(serialized);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

router.get('/stream', (req, res) => {
    const role = String(req.query.role || '').trim().toLowerCase();
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!role || !email) return res.status(401).json({ message: 'Unauthorized' });

    const bucket = roleToBucket(role);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    res.write('retry: 3000\n\n');

    const clientId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const keepAlive = setInterval(() => {
        try {
            res.write(':keep-alive\n\n');
        } catch (_) {}
    }, 25000);

    announcementSseClients.set(clientId, { id: clientId, res, role, bucket, email });
    try {
        sseWrite(res, 'ready', { ok: true });
    } catch (_) {}

    req.on('close', () => {
        clearInterval(keepAlive);
        announcementSseClients.delete(clientId);
    });
});

router.get('/news', async (req, res) => {
    try {
        const limitRaw = req.query.limit != null ? String(req.query.limit) : '';
        const picked = await getLiveNews(limitRaw);
        res.json(
            picked.map((n) => ({
                id: n.id,
                category: n.category,
                label: n.label,
                source: n.source,
                title: n.title,
                summary: n.summary,
                url: n.url,
                imageUrl: n.imageUrl || '',
                publishedAt: n.publishedAt || null
            }))
        );
    } catch (err) {
        console.error('News feed error:', err.message);
        res.status(200).json(fallbackLiveNews());
    }
});

// Proxy only images from the allowlisted official publishers. This avoids
// browser hotlink/referrer restrictions while keeping the endpoint SSRF-safe.
router.get('/news/image', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!isOfficialNewsImageUrl(rawUrl)) {
        return res.status(400).json({ message: 'Unsupported news image URL.' });
    }
    try {
        const response = await fetch(rawUrl, {
            headers: {
                Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
                'User-Agent': 'PascualingaNewsBot/1.0'
            },
            redirect: 'follow'
        });
        const finalUrl = response.url || rawUrl;
        const contentType = String(response.headers.get('content-type') || '').split(';')[0].toLowerCase();
        if (!response.ok || !isOfficialNewsImageUrl(finalUrl) || !contentType.startsWith('image/')) {
            return res.status(502).json({ message: 'Official news image is unavailable.' });
        }
        const body = Buffer.from(await response.arrayBuffer());
        if (!body.length || body.length > 10 * 1024 * 1024) {
            return res.status(502).json({ message: 'Official news image is invalid.' });
        }
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', `public, max-age=${NEWS_IMAGE_CACHE_SECONDS}, stale-while-revalidate=86400`);
        return res.send(body);
    } catch (_) {
        return res.status(502).json({ message: 'Official news image is unavailable.' });
    }
});

// @route   POST api/announcements
// @desc    Create a new announcement
router.post('/', requireRole(['admin']), announcementWriteRateLimit, async (req, res) => {
    try {
        const cleanStr = (v) => String(v || "").trim();
        const titleRaw = cleanStr(req.body?.title);
        const contentRaw = cleanStr(req.body?.content);
        const priorityRaw = cleanStr(req.body?.priority || 'Normal') || 'Normal';
        const targetRaw = cleanStr(req.body?.target || 'All') || 'All';
        const authorRaw = cleanStr(req.auth?.email || 'Admin') || 'Admin';
        const pinnedRaw = req.body?.pinned === true;
        const expiresAtRaw = req.body?.expiresAt;

        if (!titleRaw) return res.status(400).json({ message: "Announcement title is required." });
        if (titleRaw.length < 4) return res.status(400).json({ message: "Announcement title is too short (min 4 characters)." });
        if (titleRaw.length > 160) return res.status(400).json({ message: "Announcement title is too long (max 160 characters)." });
        if (!contentRaw) return res.status(400).json({ message: "Announcement message / content is required." });
        if (contentRaw.length < 6) return res.status(400).json({ message: "Announcement message is too short (min 6 characters)." });
        if (contentRaw.length > 4000) return res.status(400).json({ message: "Announcement message is too long (max 4000 characters)." });

        const allowedPriority = new Set(['Low', 'Normal', 'High', 'Urgent', 'Info']);
        const priority = allowedPriority.has(priorityRaw) ? priorityRaw : 'Normal';

        const allowedTargets = new Set([
            'All', 'Doctor', 'Nurse', 'Staff', 'Admin', 'Patient', 'Pharmacist', 'Cashier',
            'Doctor Secretary', "Doctor's Secretary", 'MedTech', 'Medtechs', 'Radiographer', 'Radiographer (X-ray)',
            'ECG Operator', 'Physical Therapist', 'Office Staff', 'Clinical Staff'
        ]);
        if (!allowedTargets.has(targetRaw)) return res.status(400).json({ message: 'Unsupported announcement target.' });
        const target = targetRaw;

        const parsedExpires = expiresAtRaw ? new Date(expiresAtRaw) : null;
        if (expiresAtRaw && Number.isNaN(parsedExpires.getTime())) return res.status(400).json({ message: 'Invalid announcement expiry.' });
        const expires_at = parsedExpires && !Number.isNaN(parsedExpires.getTime()) ? parsedExpires : null;

        const announcement = await prisma.$transaction(async tx => {
            const created = await tx.announcements.create({
                data: {
                    title: titleRaw,
                    content: contentRaw,
                    priority,
                    target,
                    author: authorRaw,
                    pinned: pinnedRaw,
                    expires_at
                }
            });

            // Log Activity
            await tx.activity_logs.create({
                data: {
                    actor_name: req.auth.email,
                    role: 'Admin',
                    action: 'Create',
                    target: 'Announcement',
                    details: `Posted announcement: ${titleRaw}`
                }
            });

            return created;
        });

        if (!announcement) return res.status(500).json({ message: 'Server Error' });
        broadcastAnnouncement(announcement);
        const normalized = { ...announcement, id: announcement.id ? announcement.id.toString() : undefined };
        normalized.createdAt = normalized.created_at || normalized.createdAt;
        normalized.expiresAt = normalized.expires_at || normalized.expiresAt;
        res.json(normalized);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server Error' });
    }
});

// @route   PATCH api/announcements/:id
// @desc    Update pinned/expiry for an announcement
router.patch('/:id', requireRole(['admin']), announcementWriteRateLimit, async (req, res) => {
    try {
        const { pinned, expiresAt } = req.body || {};
        if (!/^\d+$/.test(String(req.params.id || ''))) return res.status(400).json({ message: 'Invalid announcement id.' });
        const id = BigInt(req.params.id);
        const hasPinned = typeof pinned === 'boolean';
        const clearExpiry = expiresAt === null;
        const hasExpires = typeof expiresAt === 'string';
        const parsedExpires = hasExpires ? new Date(expiresAt) : null;
        const nextExpires = parsedExpires && !Number.isNaN(parsedExpires.getTime()) ? parsedExpires : null;

        const updated = await prisma.$transaction(async tx => {
            const rows = await tx.$queryRaw`
                UPDATE announcements
                SET
                  pinned = CASE WHEN ${hasPinned} THEN ${pinned} ELSE pinned END,
                  expires_at = CASE
                    WHEN ${clearExpiry} THEN NULL
                    WHEN ${hasExpires} THEN ${nextExpires}
                    ELSE expires_at
                  END
                WHERE id = ${id}
                RETURNING id, title, content, priority, target, author, pinned, expires_at, created_at
            `;
            const updated = Array.isArray(rows) ? rows[0] : null;
            if (!updated) return null;
            await tx.activity_logs.create({
                data: {
                    actor_name: String(req.auth?.email || 'Admin'),
                    role: 'Admin',
                    action: 'Update Announcement',
                    target: String(updated.id),
                    details: `Updated announcement controls: ${updated.title}`.slice(0, 1000)
                }
            });
            return updated;
        });
        if (!updated) return res.status(404).json({msg:'Announcement not found'});
        res.json({ ...updated, id: updated.id.toString(), createdAt: updated.created_at, expiresAt: updated.expires_at });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

// @route   DELETE api/announcements/:id
// @desc    Delete an announcement
router.delete('/:id', requireRole(['admin']), announcementWriteRateLimit, async (req, res) => {
    try {
        if (!/^\d+$/.test(String(req.params.id || ''))) return res.status(400).json({ message: 'Invalid announcement id.' });
        const announcement = await prisma.announcements.findUnique({
            where: { id: BigInt(req.params.id) }
        });

        if (!announcement) {
            return res.status(404).json({ msg: 'Announcement not found' });
        }

        await prisma.$transaction(async tx => {
            await tx.announcements.delete({
                where: { id: BigInt(req.params.id) }
            });

            // Log Activity
            await tx.activity_logs.create({
                data: {
                    actor_name: String(req.auth?.email || 'Admin'),
                    role: 'Admin',
                    action: 'Delete',
                    target: 'Announcement',
                    details: `Deleted announcement: ${announcement.title}`
                }
            });

        });

        res.json({ msg: 'Announcement removed' });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

module.exports = router;
module.exports._newsTest = { decodeXmlEntities, stripHtml, compactSummary, fallbackLiveNews, isOfficialNewsUrl, isOfficialNewsImageUrl, parsePhilHealthListing, enrichPhilHealthArticle, enrichOfficialArticleImage, selectBalancedNews };

