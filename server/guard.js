// Protection for sharing the app with testers (e.g. through a tunnel link).
// - an optional ACCESS_CODE: without the right cookie the API (and the microphone socket) refuse to work
// - a simple rate limiter so a runaway page or a leaked link cannot run up the API bills
// Pure helpers, tested without a server.

import { timingSafeEqual } from 'node:crypto';

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export const COOKIE = 'rc_access';

// With no ACCESS_CODE set everyone is allowed (normal local use).
export function isAuthorized(accessCode, cookieHeader) {
  if (!accessCode) return true;
  const got = parseCookies(cookieHeader)[COOKIE];
  return got !== undefined && safeEqual(got, accessCode);
}

export function accessCookie(accessCode, secure) {
  return `${COOKIE}=${encodeURIComponent(accessCode)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 24 * 3600}${secure ? '; Secure' : ''}`;
}

export const codeMatches = (accessCode, given) => !!accessCode && given != null && safeEqual(given, accessCode);

// Sliding-window limiter: at most `max` hits per `windowMs` for each key.
export class RateLimiter {
  constructor(max, windowMs = 60000) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  hit(key = 'all', now = Date.now()) {
    const recent = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) { this.hits.set(key, recent); return false; }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

// ---------- spending budgets for a public demo ----------
// With no access code, anyone can use the site, so the money is protected with daily budgets instead of a password.
// A budget resets at midnight UTC (and when the server restarts, which only makes it more generous, never less safe).
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

export class DailyBudget {
  constructor(limit) {
    this.limit = limit;
    this.used = 0;
    this.day = null;
  }

  #roll(now) {
    const d = dayOf(now);
    if (d !== this.day) { this.day = d; this.used = 0; }
  }

  left(now = Date.now()) {
    this.#roll(now);
    return Math.max(0, this.limit - this.used);
  }

  // Spend `n` if there is room: true when spent, false (and nothing spent) when not.
  take(n = 1, now = Date.now()) {
    this.#roll(now);
    if (this.used + n > this.limit) return false;
    this.used += n;
    return true;
  }

  // Give back what a failed attempt took (it cost nothing, so it should not use up the day).
  refund(n = 1, now = Date.now()) {
    this.#roll(now);
    this.used = Math.max(0, this.used - n);
  }
}

// The same per visitor (one budget for each key, e.g. an IP address).
export class KeyedDailyBudget {
  constructor(limit, maxKeys = 10000) {
    this.limit = limit;
    this.maxKeys = maxKeys;
    this.map = new Map();
  }

  #get(key) {
    let b = this.map.get(key);
    if (!b) {
      b = new DailyBudget(this.limit);
      this.map.set(key, b);
      if (this.map.size > this.maxKeys) this.map.delete(this.map.keys().next().value);
    }
    return b;
  }

  left(key, now = Date.now()) { return this.#get(key).left(now); }
  take(key, n = 1, now = Date.now()) { return this.#get(key).take(n, now); }
  refund(key, n = 1, now = Date.now()) { this.#get(key).refund(n, now); }
}

// Who may use the site:
//   'open'    local use (not on a public host): everyone, no limits beyond the rate limiter
//   'code'    an ACCESS_CODE is set: only people who opened the link with the code
//   'demo'    PUBLIC_DEMO=true on a public host: everyone, but with daily budgets
//   'locked'  a public host with neither: nothing that costs money works (the safe default)
export function accessMode({ publicHost = false, accessCode = '', publicDemo = false } = {}) {
  if (accessCode) return 'code';
  if (!publicHost) return 'open';
  return publicDemo ? 'demo' : 'locked';
}
