import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { unstable_cache } from "next/cache";
import { after } from "next/server";
import type { CalendarDay, DescriptionSection, GuestDetails, HeldReservation, Listing, Quote, QuoteLine, Review, ReviewSet, SectionKey, StayRequest } from "./types";
import { addDays, nightsBetween, todayInBrazil } from "./dates";
import * as mock from "./mock";
import { amenityId } from "./amenities";
import type { T } from "./i18n";
import { isAllowedImage } from "./image-hosts";

const API = "https://open-api.guesty.com";

// Written to the quote and read back from reports as the reservation's source.
export const RESERVATION_SOURCE = "site-wecare";

// A reservation in this status sits on the calendar while the guest pays; Guesty releases it on its own.
export const HOLD_STATUS = "reserved";

export class GuestyError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export function guestyConfigured(): boolean {
  return Boolean(process.env.GUESTY_CLIENT_ID && process.env.GUESTY_CLIENT_SECRET);
}

/**
 * Without credentials we serve sample listings so the pages can be built and
 * reviewed locally. Production never falls back: a missing key there must fail
 * loudly instead of showing guests fake properties.
 */
function mockMode(): boolean {
  if (guestyConfigured()) return false;
  if (process.env.WECARE_PRODUCTION === "1" || process.env.VERCEL_ENV === "production") {
    throw new GuestyError("Guesty credentials are not configured");
  }
  return true;
}

// ---------------------------------------------------------------------------
// Auth — Guesty issues at most 5 tokens per day per client id (each valid 24 h), so the token
// is cached on disk and survives restarts and deploys; every process on the machine reuses it.
// Use a client id of its own for this site: the limit is per client id, not per system.
// ---------------------------------------------------------------------------

const TOKEN_FILE = process.env.GUESTY_TOKEN_FILE || path.join(tmpdir(), "wecare-site-guesty-token.json");
const REFRESH_MARGIN_MS = 10 * 60_000;

type StoredToken = { token: string; expiresAt: number };
let memoryToken: StoredToken | null = null;
let tokenPromise: Promise<string> | null = null;
let lastForcedRefresh = 0;

const fresh = (t: StoredToken | null): t is StoredToken => Boolean(t && t.expiresAt - Date.now() > REFRESH_MARGIN_MS);

async function readTokenFile(): Promise<StoredToken | null> {
  try {
    const t = JSON.parse(await readFile(TOKEN_FILE, "utf8")) as StoredToken;
    return typeof t.token === "string" && typeof t.expiresAt === "number" ? t : null;
  } catch {
    return null;
  }
}

async function writeTokenFile(t: StoredToken): Promise<void> {
  try {
    await mkdir(path.dirname(TOKEN_FILE), { recursive: true });
    const tmp = `${TOKEN_FILE}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(t), { mode: 0o600 });
    await rename(tmp, TOKEN_FILE);
  } catch (err) {
    console.error("[reservas] could not cache the Guesty token on disk", err);
  }
}

async function accessToken(force = false): Promise<string> {
  if (!force) {
    if (fresh(memoryToken)) return memoryToken.token;
    const stored = await readTokenFile();
    if (fresh(stored)) {
      memoryToken = stored;
      return stored.token;
    }
  }
  tokenPromise ??= (async () => {
    const res = await fetch(`${API}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        scope: "open-api",
        client_id: process.env.GUESTY_CLIENT_ID!,
        client_secret: process.env.GUESTY_CLIENT_SECRET!,
      }),
      cache: "no-store",
    });
    if (!res.ok) throw new GuestyError(`Guesty auth failed (${res.status})`, res.status);
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) throw new GuestyError("Guesty auth returned no token");
    memoryToken = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 86_400) * 1000 };
    await writeTokenFile(memoryToken);
    return memoryToken.token;
  })().finally(() => {
    tokenPromise = null;
  });
  return tokenPromise;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Open API limit: 15 req/s, 120/min, 5000/h — shared with everything else on the account (the Jarvis
// agent included). Calls are spaced out here, and a 429 waits for Retry-After instead of hammering.
// TODO if 429s show up in the logs: read X-RateLimit-Remaining-Minute and slow down before hitting it.
const MIN_GAP_MS = 150;
let nextSlot = 0;

// Transient failures (5xx, network) are retried with exponential backoff and jitter, as Guesty's docs
// recommend: only for reads by default, because repeating a write such as creating a reservation can
// duplicate it. `retryWrites` opts a write in, for gateway errors only (the request never reached Guesty).
const MAX_RETRIES = 3;
const backoff = (attempt: number) => Math.min(1000 * 2 ** attempt, 15_000) * (0.5 + Math.random() / 2);
const GATEWAY = new Set([502, 503, 504]);

async function call<T>(method: string, pathAndQuery: string, body?: unknown, opts: { retryWrites?: boolean } = {}): Promise<T> {
  let forcedAuth = false;
  const isRead = method === "GET";
  for (let attempt = 0; ; attempt++) {
    const wait = Math.max(0, nextSlot - Date.now());
    nextSlot = Math.max(nextSlot, Date.now()) + MIN_GAP_MS;
    if (wait) await sleep(wait);

    // Outside the retry: a token failure must not be repeated (5 tokens per day).
    const token = await accessToken();
    let res: Response;
    try {
      res = await fetch(`${API}${pathAndQuery}`, {
        method,
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      if (isRead && attempt < MAX_RETRIES) {
        await sleep(backoff(attempt));
        continue;
      }
      throw err;
    }
    if (res.status === 429 && attempt < MAX_RETRIES) {
      await sleep(Math.min(Math.max(Number(res.headers.get("Retry-After")) || 1, 1), 15) * 1000);
      continue;
    }
    if (attempt < MAX_RETRIES && ((isRead && res.status >= 500) || (opts.retryWrites && GATEWAY.has(res.status)))) {
      await sleep(backoff(attempt));
      continue;
    }
    // An expired or revoked token: renew once (at most every 10 min, to protect the 5-per-day limit).
    if ((res.status === 401 || res.status === 403) && !forcedAuth && Date.now() - lastForcedRefresh > REFRESH_MARGIN_MS) {
      forcedAuth = true;
      lastForcedRefresh = Date.now();
      await accessToken(true);
      continue;
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      const e = (json as { error?: { message?: string }; message?: string } | null) ?? {};
      throw new GuestyError(`Guesty ${method} ${pathAndQuery.split("?")[0]} failed (${res.status}): ${e.error?.message ?? e.message ?? text.slice(0, 200)}`, res.status);
    }
    return json as T;
  }
}

const qs = (params: Record<string, string | number | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k).replace(/%5B/g, "[").replace(/%5D/g, "]")}=${encodeURIComponent(String(v)).replace(/%2C/g, ",")}`)
    .join("&");

// ---------------------------------------------------------------------------
// Mapping
//
// The public listing id is the number in the WC code ("WC-00388 - Afonso Braz 1908" → 388): it keeps
// URLs, order ids and caches numeric and stable. The 24-character Guesty id stays on the server.
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;

const num = (v: unknown, fallback = 0) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? fallback : Number(v));
const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const rec = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});

const codeOf = (nickname: string): number | null => {
  const m = /^\s*WC-0*(\d+)/i.exec(nickname);
  return m ? Number(m[1]) : null;
};

const SECTION_FIELDS: [SectionKey, string][] = [
  ["summary", "summary"],
  ["space", "space"],
  ["access", "access"],
  ["interaction", "interactionWithGuests"],
  ["neighborhood", "neighborhood"],
  ["transit", "transit"],
  ["notes", "notes"],
];

// Titles carry a brand suffix ("… | Wecare Hosting") that is noise on our own site.
const BRAND_SUFFIX = /\s*[|\-–—]\s*we\s*care(\s*hosting)?\s*$/i;
const cleanTitle = (t: string) => t.replace(BRAND_SUFFIX, "").trim();

// Guesty listing tags that mean "do not sell this directly".
const HIDDEN_TAGS = new Set(["inativo", "restrito"]);

function isPublic(raw: Raw): boolean {
  if (raw.active !== true || raw.isListed !== true || raw.isTest === true) return false;
  if (codeOf(str(raw.nickname)) === null) return false;
  if (/\bteste?\b/i.test(str(raw.title)) || /\bteste?\b/i.test(str(raw.nickname))) return false;
  const tags = Array.isArray(raw.tags) ? (raw.tags as unknown[]).map((t) => str(t).toLowerCase()) : [];
  return !tags.some((t) => HIDDEN_TAGS.has(t));
}

/**
 * Whitelists public fields only. The raw Guesty object also carries the exact address, owner and
 * internal notes — none of that may ever reach a page, a cache entry or the browser.
 */
function mapListing(raw: Raw): Listing {
  const pics = (Array.isArray(raw.pictures) ? (raw.pictures as Raw[]) : [])
    .slice(0, 40)
    .map((p) => ({ url: str(p.original) || str(p.large) || str(p.regular), caption: str(p.caption) }))
    .filter((img) => isAllowedImage(img.url));
  const amenities = (Array.isArray(raw.amenities) ? (raw.amenities as unknown[]) : []).map((a) => amenityId(str(a))).filter((a): a is string => Boolean(a));

  const pd = rec(raw.publicDescription);
  const sections: DescriptionSection[] = SECTION_FIELDS.map(([key, field]) => ({ key, text: str(pd[field]) })).filter((s) => s.text);
  const address = rec(raw.address);
  const terms = rec(raw.terms);
  const prices = rec(raw.prices);
  const hour = (v: unknown) => numOrNull(str(v).split(":")[0]);
  const lat = numOrNull(address.lat);
  const lng = numOrNull(address.lng);
  const title = cleanTitle(str(raw.title));

  return {
    id: codeOf(str(raw.nickname))!,
    name: title,
    city: str(address.city),
    state: str(address.state),
    neighborhood: "",
    description: sections.map((s) => s.text).join("\n\n"),
    sections,
    // Guesty keeps one language; English visitors get the site's own translation (see translate.ts).
    nameEn: title,
    descriptionEn: "",
    houseRules: str(pd.houseRules),
    personCapacity: num(raw.accommodates, 1),
    bedrooms: num(raw.bedrooms),
    beds: num(raw.beds),
    bathrooms: num(raw.bathrooms),
    basePrice: withMarkup(num(prices.basePrice)),
    currency: str(prices.currency) || "BRL",
    minNights: num(terms.minNights, 1),
    maxNights: num(terms.maxNights, 365),
    checkInTime: hour(raw.defaultCheckInTime),
    checkOutTime: hour(raw.defaultCheckOutTime),
    // Rounded to ~1 km: enough for "which area", never the building.
    lat: lat === null ? null : Math.round(lat * 100) / 100,
    lng: lng === null ? null : Math.round(lng * 100) / 100,
    rating: null, // ratings are switched off on the site (features.ts); see getReviews
    images: pics,
    amenities: [...new Set(amenities)],
  };
}

// The Guesty calendar shows the price before the 12% markup that the quote adds for direct bookings
// (verified in the quote's settings: markup 12 PERCENTAGE). Showing the calendar price would make the
// total at checkout look higher than what the search promised, so shown prices carry the markup.
// Override with GUESTY_PRICE_MARKUP (1 = no markup) if the account setting changes.
const PRICE_MARKUP = (() => {
  const v = Number(process.env.GUESTY_PRICE_MARKUP ?? 1.12);
  return Number.isFinite(v) && v >= 1 && v < 2 ? v : 1.12;
})();
const withMarkup = (price: number) => Math.round(price * PRICE_MARKUP);

function mapDay(raw: Raw): CalendarDay {
  return {
    date: str(raw.date),
    available: str(raw.status) === "available",
    price: withMarkup(num(raw.price)),
    minimumStay: num(raw.minNights, 1),
    closedOnArrival: raw.cta === true,
    closedOnDeparture: raw.ctd === true,
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Optional allowlist (WC numbers, e.g. "388,67") so only properties cleared for direct booking show up. */
function allowedIds(): Set<number> | null {
  const ids = (process.env.GUESTY_LISTING_CODES ?? "").split(",").map((s) => Number(s.trim())).filter(Boolean);
  return ids.length ? new Set(ids) : null;
}

const LISTING_FIELDS = "_id nickname title active isListed isTest tags accommodates bedrooms bathrooms beds address terms prices defaultCheckInTime defaultCheckOutTime publicDescription pictures amenities";

async function fetchAllRawListings(): Promise<Raw[]> {
  const rows: Raw[] = [];
  for (let skip = 0; skip < 2000; skip += 100) {
    const page = await call<{ results?: Raw[]; pagination?: { hasMore?: boolean } }>("GET", `/v1/listings?${qs({ fields: LISTING_FIELDS, limit: 100, skip })}`);
    rows.push(...(page.results ?? []));
    if (!page.pagination?.hasMore) break;
  }
  return rows;
}

/**
 * What the search page, the quote and the availability index need: no long texts, six photos
 * (the full list would blow past the 2 MB limit of the Next.js data cache).
 */
function toSummary(l: Listing): Listing {
  return { ...l, description: "", sections: [], descriptionEn: "", houseRules: "", images: l.images.slice(0, 6) };
}

type ListingIndex = { listings: Listing[]; guestyIds: Record<number, string> };

const fetchListings = unstable_cache(
  async (): Promise<ListingIndex> => {
    const allow = allowedIds();
    const out: ListingIndex = { listings: [], guestyIds: {} };
    for (const raw of (await fetchAllRawListings()).filter(isPublic)) {
      const l = mapListing(raw);
      if (allow && !allow.has(l.id)) continue;
      if (out.guestyIds[l.id]) continue; // a duplicated WC code: keep the first, never mix two properties
      out.guestyIds[l.id] = str(raw._id);
      out.listings.push(toSummary(l));
    }
    return out;
  },
  ["guesty-listings-v1"],
  { revalidate: 3600, tags: ["guesty-listings"] },
);

/** Summaries (no description or house rules; at most 6 photos; amenity ids kept for filtering). */
export async function getListings(): Promise<Listing[]> {
  if (mockMode()) return mock.listings;
  return (await fetchListings()).listings;
}

export async function getListingSummary(id: number): Promise<Listing | null> {
  return (await getListings()).find((l) => l.id === id) ?? null;
}

/** The Guesty id for a listing we publish; null for anything else, so a made-up id never reaches Guesty. */
async function guestyIdOf(id: number): Promise<string | null> {
  return (await fetchListings()).guestyIds[id] ?? null;
}

/** Full listing for its own page. */
export async function getListing(id: number): Promise<Listing | null> {
  if (mockMode()) return mock.listings.find((l) => l.id === id) ?? null;
  const gid = await guestyIdOf(id);
  if (!gid) return null;
  return unstable_cache(
    async (): Promise<Listing | null> => {
      const raw = await call<Raw>("GET", `/v1/listings/${gid}?${qs({ fields: LISTING_FIELDS })}`);
      return isPublic(raw) ? mapListing(raw) : null;
    },
    ["guesty-listing-v1", String(id)],
    { revalidate: 3600, tags: ["guesty-listings", `guesty-listing-${id}`] },
  )();
}

// ---------------------------------------------------------------------------
// Reviews — GET /v1/reviews filters by listing, so each listing is read on its own (and cached 6 h).
// Airbnb reviews arrive on a 1–5 scale; the site stores 0–10. The reviewer's name is not part of the
// review, so it stays empty (LGPD: first name only, and only when known).
// ---------------------------------------------------------------------------

const CHANNEL_SOURCE: Record<string, Review["source"]> = { airbnb2: "airbnb", bookingCom: "booking" };
const MAX_REVIEWS_PER_LISTING = 40;
const MAX_REVIEW_CHARS = 700;
const NO_REVIEWS: ReviewSet = { total: 0, items: [] };

const fetchReviews = (listingId: number, gid: string) =>
  unstable_cache(
    async (): Promise<ReviewSet> => {
      const reviews: Review[] = [];
      for (let skip = 0; skip < 500; skip += 100) {
        const page = await call<{ data?: Raw[] }>("GET", `/v1/reviews?${qs({ listingId: gid, limit: 100, skip })}`);
        for (const r of page.data ?? []) {
          const raw = rec(r.rawReview);
          const text = str(raw.public_review);
          if (!text || raw.hidden === true || str(raw.reviewer_role) === "host") continue;
          const stars = num(raw.overall_rating);
          if (!stars) continue;
          reviews.push({
            name: "",
            rating: stars * 2,
            text: text.length > MAX_REVIEW_CHARS ? `${text.slice(0, MAX_REVIEW_CHARS).trimEnd()}…` : text,
            date: (str(raw.submitted_at) || str(r.createdAt)).slice(0, 10),
            source: CHANNEL_SOURCE[str(r.channelId)] ?? null,
          });
        }
        if ((page.data ?? []).length < 100) break;
      }
      reviews.sort((a, b) => b.date.localeCompare(a.date));
      return { total: reviews.length, items: reviews.slice(0, MAX_REVIEWS_PER_LISTING) };
    },
    ["guesty-reviews-v1", String(listingId)],
    { revalidate: 6 * 3600, tags: ["guesty-reviews", `guesty-reviews-${listingId}`] },
  )();

export async function getReviews(listingId: number): Promise<ReviewSet> {
  if (mockMode()) return NO_REVIEWS;
  const gid = await guestyIdOf(listingId);
  return gid ? fetchReviews(listingId, gid) : NO_REVIEWS;
}

/**
 * For pages: the reviews if they are ready within `waitMs`, otherwise none for now; the work finishes
 * after the response so the next visit has them.
 */
export async function getReviewsWithin(listingId: number, waitMs: number): Promise<ReviewSet> {
  const work = getReviews(listingId);
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), waitMs));
  const ready = await Promise.race([work.catch(() => NO_REVIEWS), timeout]);
  if (ready) return ready;
  work.catch((err) => console.error("[reservas] reviews failed to load", err));
  try {
    after(() => work.then(() => undefined, () => undefined));
  } catch {
    // outside a request: the promise simply keeps running
  }
  return NO_REVIEWS;
}

/** Warms the reviews cache one listing at a time (maintenance job). */
export async function warmReviews(): Promise<number> {
  const listings = await getListings();
  for (const l of listings) await getReviews(l.id).catch((err) => console.error(`[reservas] reviews warm-up skipped ${l.id}`, err));
  return listings.length;
}

/** Always fresh: availability is the one thing we can never serve stale. Both ends inclusive. */
export async function getCalendar(listingId: number, startDate: string, endDate: string): Promise<CalendarDay[]> {
  if (mockMode()) return mock.calendar(listingId, startDate, endDate);
  const gid = await guestyIdOf(listingId);
  if (!gid) return [];
  const res = await call<{ data?: { days?: Raw[] } }>("GET", `/v1/availability-pricing/api/calendar/listings/${gid}?${qs({ startDate, endDate })}`);
  return (res.data?.days ?? []).map(mapDay);
}

// ---------------------------------------------------------------------------
// Availability index — what the search page filters on
// ---------------------------------------------------------------------------

/**
 * Compact per-listing snapshot of the next INDEX_DAYS days. Search results come
 * from here (at most ~20 min stale); the listing page and checkout always
 * re-check the live calendar, so a stale entry can never produce a booking.
 */
export type AvailabilityIndex = {
  start: string;
  builtAt: string;
  listings: Record<number, { open: string; minStay: number[]; price: number[]; noArrive: string; noDepart: string }>;
};

export const INDEX_DAYS = 180;
const INDEX_BATCH = 8; // listings per call: the multi-listing calendar endpoint keeps the whole build at ~10 calls

const buildAvailabilityIndex = unstable_cache(
  async (start: string): Promise<AvailabilityIndex> => {
    const { listings, guestyIds } = mockMode() ? { listings: mock.listings, guestyIds: {} as Record<number, string> } : await fetchListings();
    const end = addDays(start, INDEX_DAYS - 1);
    const index: AvailabilityIndex = { start, builtAt: new Date().toISOString(), listings: {} };
    const byGuestyId = new Map(Object.entries(guestyIds).map(([code, gid]) => [gid, Number(code)]));

    const fill = (listing: Listing, days: CalendarDay[]) => {
      const byDate = new Map(days.map((d) => [d.date, d]));
      const entry = { open: "", minStay: [] as number[], price: [] as number[], noArrive: "", noDepart: "" };
      for (let i = 0; i < INDEX_DAYS; i++) {
        const d = byDate.get(addDays(start, i));
        entry.open += d?.available ? "1" : "0";
        entry.noArrive += d?.closedOnArrival ? "1" : "0";
        entry.noDepart += d?.closedOnDeparture ? "1" : "0";
        entry.minStay.push(d?.minimumStay ?? listing.minNights);
        entry.price.push(d?.price ?? listing.basePrice);
      }
      index.listings[listing.id] = entry;
    };

    if (mockMode()) {
      for (const l of listings) fill(l, mock.calendar(l.id, start, end));
      return index;
    }
    for (let i = 0; i < listings.length; i += INDEX_BATCH) {
      const batch = listings.slice(i, i + INDEX_BATCH);
      try {
        const ids = batch.map((l) => guestyIds[l.id]).join(",");
        const res = await call<{ data?: { days?: Raw[] } }>("GET", `/v1/availability-pricing/api/calendar/listings?${qs({ listingIds: ids, startDate: start, endDate: end })}`);
        const perListing = new Map<number, CalendarDay[]>();
        for (const d of res.data?.days ?? []) {
          const code = byGuestyId.get(str(d.listingId));
          if (code !== undefined) (perListing.get(code) ?? perListing.set(code, []).get(code)!).push(mapDay(d));
        }
        for (const l of batch) if (perListing.has(l.id)) fill(l, perListing.get(l.id)!);
      } catch (err) {
        console.error(`[reservas] availability index skipped a batch of ${batch.length} listings:`, err);
      }
    }
    return index;
  },
  ["guesty-availability-index"],
  { revalidate: 1200, tags: ["guesty-availability"] },
);

export async function getAvailabilityIndex(): Promise<AvailabilityIndex> {
  return buildAvailabilityIndex(todayInBrazil());
}

// ---------------------------------------------------------------------------
// Quote — POST /v1/quotes prices the stay with the listing's own rules (rates, fees, taxes, markup).
// Guesty refuses a quote for unavailable dates or a term violation (400 VALIDATION_ERROR).
// ---------------------------------------------------------------------------

type QuoteResponse = { _id: string; rates?: { ratePlans?: { ratePlan?: Raw; notApplicable?: unknown; money?: { money?: Raw } }[] } };

export async function getQuote(stay: StayRequest, currency: string, t: T): Promise<Quote> {
  const nights = nightsBetween(stay.checkin, stay.checkout);
  if (mockMode()) return mock.quote(stay, currency, t);
  const gid = await guestyIdOf(stay.listingId);
  if (!gid) throw new GuestyError("Unknown listing");

  const quote = await call<QuoteResponse>("POST", "/v1/quotes", {
    listingId: gid,
    checkInDateLocalized: stay.checkin,
    checkOutDateLocalized: stay.checkout,
    source: RESERVATION_SOURCE,
    guestsCount: stay.guests,
    numberOfGuests: { numberOfAdults: stay.guests, numberOfChildren: 0, numberOfInfants: 0 },
    ignoreTerms: false,
    ignoreCalendar: false,
    ignoreBlocks: false,
  });

  const plan = (quote.rates?.ratePlans ?? []).find((p) => !p.notApplicable);
  const items = (Array.isArray(plan?.money?.money?.invoiceItems) ? (plan!.money!.money!.invoiceItems as Raw[]) : []);
  const lines: QuoteLine[] = [];
  for (const item of items) {
    const amount = num(item.amount);
    if (!amount) continue;
    const kind = str(item.normalType);
    const label = kind === "AF" ? t.n(nights, t.night) : kind === "CF" ? t.fee.cleaningFee : kind === "TAX" || item.isTax === true ? t.taxes : str(item.title);
    lines.push({ label, amount });
  }
  const total = Math.round(lines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100;
  if (!plan || !total) throw new GuestyError("Guesty returned no price for these dates");

  return { ...stay, nights, currency, lines, total, guestyQuoteId: quote._id, ratePlanId: str(plan.ratePlan?._id) || undefined };
}

// ---------------------------------------------------------------------------
// Writes
//
// A hold is a reservation with status "reserved" and reservedUntil 0.5 h: it blocks the calendar and
// Guesty lets it lapse on its own. Our own sweep (expireHolds) is the safety net. Overlap is refused by
// Guesty when the quote is created; after creating a hold we still look for anything else on the same
// nights, because two guests can quote the same dates at the same moment.
//
// Verified against the live API on 2026-12-15 (test listing WC-00674, far-future dates, all undone):
// - reserved + reservedUntil 0.5 blocks the night ("reserved" in the calendar) and returns reservedExpiresAt;
// - a second quote or a second reservation on the same night is refused with 400 VALIDATION_ERROR
//   ("not availability to create this reservation");
// - PUT status "confirmed" promotes the hold in place (same id, code GY-xxxxxxxx);
// - POST /v1/payments/record with method OTHER is accepted (status SUCCEEDED);
// - PUT status "expired" releases a hold and the nights are "available" again immediately;
// - cancelling needs one of Guesty's fixed reasons ("No Reason Provided" is accepted);
// - the internal note written with PUT .../notes comes back as `otherNotes` in the reports search.
// Not verified: what Guesty does by itself when reservedUntil passes (our sweep covers it either way).
// ---------------------------------------------------------------------------

export const HOLD_MINUTES = 30;
const HOLD_NOTE = /Reserva do site WeCare — aguardando pagamento até (\S+) · total (\d+(?:\.\d+)?)/;
const holdNote = (expiresAt: string, total: number) => `Reserva do site WeCare — aguardando pagamento até ${expiresAt} · total ${total.toFixed(2)}`;

// Statuses that don't occupy the calendar.
const INACTIVE = new Set(["canceled", "cancelled", "declined", "expired", "inquiry", "closed"]);

function mapReservation(raw: Raw, listingCode: number): HeldReservation {
  const note = HOLD_NOTE.exec(str(raw.otherNotes));
  const guest = rec(raw.guest);
  const phone = str(guest.phone) || (Array.isArray(guest.phones) ? str(guest.phones[0]) : "");
  const email = str(guest.email) || (Array.isArray(guest.emails) ? str(guest.emails[0]) : "");
  const expires = note?.[1] ?? null;
  return {
    id: str(raw.reservationId),
    confirmationCode: str(raw.confirmationCode) || undefined,
    listingId: listingCode,
    status: str(raw.status),
    total: note ? Number(note[2]) : num(rec(raw.money).totalGuestPayout),
    currency: str(rec(raw.money).currency) || "BRL",
    checkin: str(raw.checkInDate).slice(0, 10) || str(raw.checkIn).slice(0, 10),
    checkout: str(raw.checkOutDate).slice(0, 10) || str(raw.checkOut).slice(0, 10),
    guests: num(raw.guestsCount, 1),
    guest: { firstName: str(guest.firstName), lastName: str(guest.lastName), email, phone },
    hostNote: str(raw.otherNotes),
    holdExpiresAt: expires && !Number.isNaN(Date.parse(expires)) ? expires : null,
  };
}

async function searchReservations(filters: Record<string, string>, limit = 100): Promise<Raw[]> {
  const res = await call<{ results?: Raw[] }>("GET", `/v1/reservations-reports/reservations/search?${qs({ ...filters, limit })}`);
  return res.results ?? [];
}

const codeOfReservation = (raw: Raw): number => codeOf(str(rec(raw.listing).nickname)) ?? 0;

export class HoldConflictError extends Error {}

/** Other active reservations on any night of the stay (our own `exceptId` aside). */
async function conflictingReservations(listingGuestyId: string, checkin: string, checkout: string, exceptId: string): Promise<{ id: string; status: string; createdAt: string }[]> {
  const rows = await searchReservations({ "filter[listingId]": listingGuestyId, "filter[checkOutDate][gte]": checkin, "filter[checkInDate][lte]": checkout });
  return rows
    // the report filters are inclusive; a stay that ends on our check-in day (or starts on our check-out day) is not a conflict
    .filter((r) => str(r.checkOutDate).slice(0, 10) > checkin && str(r.checkInDate).slice(0, 10) < checkout)
    .filter((r) => str(r.reservationId) !== exceptId && !INACTIVE.has(str(r.status)))
    .map((r) => ({ id: str(r.reservationId), status: str(r.status), createdAt: str(r.createdAt) }));
}

/**
 * Blocks the dates while the guest pays. If anything else now sits on these nights, only the
 * older reservation survives: a newer hold removes itself, an older one (or a real booking) wins.
 */
export async function createHold(quote: Quote, guest: GuestDetails): Promise<HeldReservation> {
  if (mockMode()) return mock.createHold(quote, guest);
  const gid = await guestyIdOf(quote.listingId);
  if (!gid || !quote.guestyQuoteId) throw new GuestyError("Quote is missing its Guesty ids");

  const created = await call<Raw>("POST", "/v1/reservations-v3/quote", {
    quoteId: quote.guestyQuoteId,
    ...(quote.ratePlanId ? { ratePlanId: quote.ratePlanId } : {}),
    status: HOLD_STATUS,
    reservedUntil: HOLD_MINUTES / 60,
    origin: RESERVATION_SOURCE,
    guest: { firstName: guest.firstName, lastName: guest.lastName, email: guest.email, phones: [guest.phone] },
  }).catch((err) => {
    if (err instanceof GuestyError && (err.status === 400 || err.status === 409 || err.status === 422) && /not available|unavailable|availability|conflict|overlap|already/i.test(err.message)) throw new HoldConflictError(err.message);
    throw err;
  });
  const id = str(created.reservationId);
  if (!id) throw new GuestyError("Guesty created no reservation id");

  const expiresAt = str(created.reservedExpiresAt) || new Date(Date.now() + HOLD_MINUTES * 60_000).toISOString();
  try {
    // Guesty asks for a pause between changes to the same reservation.
    await sleep(2000);
    await call("PUT", `/v1/reservations-v3/${id}/notes`, { notes: { other: holdNote(expiresAt, quote.total) } });
    const conflicts = (await conflictingReservations(gid, quote.checkin, quote.checkout, id)).filter((c) => !(c.status === HOLD_STATUS && c.createdAt > str(created.creationTime || created.createdAt)));
    if (conflicts.length) throw new HoldConflictError(`Dates taken by reservation(s) ${conflicts.map((c) => c.id).join(", ")}`);
  } catch (err) {
    await releaseHold(id).catch(() => {});
    throw err;
  }

  return { id, listingId: quote.listingId, status: HOLD_STATUS, total: quote.total, currency: quote.currency, checkin: quote.checkin, checkout: quote.checkout, guests: quote.guests, guest, hostNote: holdNote(expiresAt, quote.total), holdExpiresAt: expiresAt };
}

/** A reservation by its id. Guesty cannot fetch one by id with money and guest, so the report is searched by the stay's check-in day. */
export async function getReservation(id: string, listingId: number, checkin: string): Promise<HeldReservation | null> {
  if (mockMode()) return mock.getReservation(id);
  const gid = await guestyIdOf(listingId);
  if (!gid) return null;
  const rows = await searchReservations({ "filter[listingId]": gid, "filter[checkInDate][gte]": checkin, "filter[checkInDate][lte]": checkin });
  const raw = rows.find((r) => str(r.reservationId) === id);
  return raw ? mapReservation(raw, listingId) : null;
}

/** The confirmed reservation behind an order, if there is one (the order id carries the reservation id). */
export async function findConfirmed(listingId: number, checkin: string, holdId: string): Promise<HeldReservation | null> {
  const r = await getReservation(holdId, listingId, checkin);
  return r && r.status === "confirmed" ? r : null;
}

/**
 * Turns a paid hold into a confirmed reservation in place, then records the payment taken outside
 * Guesty (InfinitePay) so the folio shows it as paid.
 */
export async function confirmHold(hold: HeldReservation, orderNsu: string, paymentNote: string): Promise<HeldReservation> {
  if (mockMode()) return mock.confirmHold(hold.id, orderNsu);
  await call("PUT", `/v1/reservations-v3/${hold.id}/status`, { status: "confirmed" });
  const note = `Reserva do site WeCare — ${paymentNote} · pedido ${orderNsu}`;
  await sleep(2000);
  await call("PUT", `/v1/reservations-v3/${hold.id}/notes`, { notes: { other: note } }).catch((err) => console.error(`[reservas] reserva ${hold.id} confirmada, mas a nota do pedido não foi gravada`, err));
  // Same pause before the payment: Guesty asks for a gap between changes to one reservation.
  await sleep(2000);
  await call(
    "POST",
    "/v1/payments/record",
    {
      reservationId: hold.id,
      amount: hold.total,
      paymentMethod: { method: "OTHER" },
      note: `InfinitePay · ${paymentNote} · pedido ${orderNsu}`.slice(0, 500),
    },
    { retryWrites: true },
  ).catch((err) => console.error(`[reservas] ALERTA: reserva ${hold.id} confirmada, mas o pagamento (${hold.total}) não foi registrado no Guesty; registrar à mão`, err));
  return { ...hold, status: "confirmed", hostNote: note, holdExpiresAt: null };
}

/**
 * Lets an unpaid hold go. "expired" is the status Guesty itself uses for a lapsed hold, so it does not
 * show up as a cancellation in reports; if Guesty refuses it we cancel instead. Guesty reopens the
 * nights on its own, so — unlike the old setup — nothing has to be reopened by hand.
 */
export async function releaseHold(id: string): Promise<void> {
  if (mockMode()) return mock.releaseHold(id);
  try {
    await call("PUT", `/v1/reservations-v3/${id}/status`, { status: "expired" });
  } catch (err) {
    if (err instanceof GuestyError && err.status && err.status >= 500) throw err;
    await call("PUT", `/v1/reservations-v3/${id}/status`, { status: "canceled", canceledBy: "HOST", cancellationReason: "No Reason Provided", cancellationNote: "Pagamento do site não concluído" });
  }
}

/** Our unpaid holds: reservations in the hold status whose internal note carries our marker. */
export async function listOpenHolds(): Promise<HeldReservation[]> {
  if (mockMode()) return mock.openHolds();
  const rows = await searchReservations({ "filter[status]": HOLD_STATUS });
  return rows.map((r) => mapReservation(r, codeOfReservation(r))).filter((r) => r.status === HOLD_STATUS && r.holdExpiresAt !== null);
}
