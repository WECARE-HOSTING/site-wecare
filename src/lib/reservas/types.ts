/** Parts of the listing description, in the order a guest reads them. Titles come from the UI language. */
export type SectionKey = "summary" | "space" | "access" | "interaction" | "neighborhood" | "transit" | "notes";
export type DescriptionSection = { key: SectionKey; text: string };

export type ListingImage = { url: string; caption: string };

export type Listing = {
  id: number;
  name: string;
  city: string;
  state: string;
  neighborhood: string;
  /** Full Portuguese description (all sections joined); used for meta tags. */
  description: string;
  sections: DescriptionSection[];
  /** English copy for English visitors; empty when the source has none (the site translates it, see translate.ts). */
  nameEn: string;
  descriptionEn: string;
  houseRules: string;
  personCapacity: number;
  bedrooms: number;
  beds: number;
  bathrooms: number;
  basePrice: number;
  currency: string;
  minNights: number;
  maxNights: number;
  checkInTime: number | null;
  checkOutTime: number | null;
  lat: number | null;
  lng: number | null;
  rating: number | null;
  images: ListingImage[];
  /** Amenity ids (see amenities.ts), not display text. */
  amenities: string[];
};

/** A published guest review, reduced to what the listing page shows. Never includes private feedback. */
export type Review = {
  /** First name only (LGPD); empty when the source has none. */
  name: string;
  /** 0–10 (Airbnb's 1–5 is doubled); stars = rating / 2. */
  rating: number;
  text: string;
  /** YYYY-MM-DD */
  date: string;
  source: "airbnb" | "booking" | null;
};

/** `total` counts every publishable review; `items` holds only the most recent ones. */
export type ReviewSet = { total: number; items: Review[] };

export type CalendarDay = {
  date: string; // YYYY-MM-DD
  available: boolean;
  price: number;
  minimumStay: number;
  closedOnArrival: boolean;
  closedOnDeparture: boolean;
};

export type QuoteLine = { label: string; amount: number };

export type Quote = {
  listingId: number;
  checkin: string;
  checkout: string;
  guests: number;
  nights: number;
  currency: string;
  lines: QuoteLine[];
  total: number;
  /** Guesty quote and rate plan this price came from; the hold is created from them. Server-side only. */
  guestyQuoteId?: string;
  ratePlanId?: string;
};

export type StayRequest = {
  listingId: number;
  checkin: string;
  checkout: string;
  guests: number;
};

export type GuestDetails = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
};

export type HeldReservation = {
  /** Guesty reservation id (24 hex characters). */
  id: string;
  /** The short code guests and the team quote (e.g. HA73367691); empty for a fresh hold. */
  confirmationCode?: string;
  listingId: number;
  status: string;
  total: number;
  currency: string;
  checkin: string;
  checkout: string;
  guests: number;
  guest: GuestDetails;
  hostNote: string;
  /** ISO timestamp after which an unpaid hold is released; null when not one of our holds. */
  holdExpiresAt: string | null;
};
