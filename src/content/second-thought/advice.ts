// Second Thought — what to tell people, per kind of data.
// -----------------------------------------------------------------------------
// One table, so the wording can be revised without touching the logic. Every
// line is a general fact about the kind of data (why it is valuable to a
// tracker) or a concrete thing the person can do, never a claim about what a
// particular company does with it. Kinds that carry little identifying weight
// (preferences, "other") get no card at all, so the card stays rare.

import type { DisclosureKind } from "../../shared/types";

export interface Advice {
  /** How the data is named in the card's title: "your e-mail address". */
  noun: string;
  /** Why a tracker would want it — one short sentence. */
  why: string;
  /** Something concrete the person can do instead — one short sentence. */
  tip: string;
}

export const ADVICE: Partial<Record<DisclosureKind, Advice>> = {
  email: {
    noun: "your e-mail address",
    why: "It is the same on every site, so it lets trackers tie this visit to the rest of your online life.",
    tip: "Use a separate alias address for shops (e.g. Firefox Relay, SimpleLogin or Hide My Email).",
  },
  name: {
    noun: "your name",
    why: "It turns an anonymous browsing profile into a profile of you.",
    tip: "If the site does not need your legal name (no delivery, no invoice), a first name or nickname will do.",
  },
  phone: {
    noun: "your phone number",
    why: "You keep it for years, and it is used to match you across sites, apps and data brokers.",
    tip: "Only give it where a call or SMS is really needed, e.g. for a delivery.",
  },
  birthday: {
    noun: "your date of birth",
    why: "Together with your name or postcode it narrows you down to almost a single person.",
    tip: "A shop rarely needs your exact birthday; skip it if you can.",
  },
  address: {
    noun: "your address",
    why: "It reveals where you live and roughly how you live, a classic input for ad targeting.",
    tip: "Give it at checkout, when it is actually needed for delivery, not when signing up.",
  },
  gender: {
    noun: "your gender",
    why: "It is one of the first things ad profiles are sorted by.",
    tip: "Choose “prefer not to say” or skip it if the site offers that.",
  },
  password: {
    noun: "a password",
    why: "Trackers are not after it, but if it leaks here and you use it elsewhere, those accounts leak too.",
    tip: "Use a password you use nowhere else; a password manager makes this easy.",
  },
  payment: {
    noun: "your payment details",
    why: "Card and bank details are the most valuable data a criminal can get from a page.",
    tip: "Pay through a provider you know (PayPal, Twint, Apple Pay) or a virtual card if the shop offers one.",
  },
  identifier: {
    noun: "an official ID number",
    why: "It identifies you for life and can be used to open accounts in your name.",
    tip: "Ask yourself whether this site really needs it; most shops do not.",
  },
  "account-link": {
    noun: "a link to another account",
    why: "Connecting accounts lets the two companies swap what they each know about you.",
    tip: "Leave it unticked unless you really want to log in that way.",
  },
};

/**
 * Pages where the person can review what a company does with ad data. Only
 * the big ad platforms have a page of their own; for everyone else the EU-wide
 * opt-out site of the advertising industry is the honest fallback.
 */
export const AD_SETTINGS: Record<string, string> = {
  Google: "https://myadcenter.google.com/",
  Meta: "https://www.facebook.com/adpreferences/",
  Amazon: "https://www.amazon.com/adprefs",
  Microsoft: "https://account.microsoft.com/privacy/ad-settings",
};
export const AD_SETTINGS_FALLBACK = "https://www.youronlinechoices.com/";
