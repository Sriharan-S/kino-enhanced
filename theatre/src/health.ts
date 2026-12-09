// What `GET /info` reports as `status` (§4.3, C-1.4).
//
// /info must stay cheap enough to use as a ping, so it never calls a Durable Object. What it reports is what this Worker
// instance has itself seen of its Durable Object calls (lobby, resolve, create, joins, subtitles), plus an operator
// switch. It is best effort: each Worker instance keeps its own record, and a new instance starts at "ok".
//
// - "quota_exhausted": a Durable Object call failed with Cloudflare's free-plan limit error (or a full database) in the
//   last 5 minutes, and none has succeeded since.
// - "degraded": at least 3 Durable Object calls failed in the last minute and none has succeeded since the last one; or
//   the operator set THEATRE_STATUS (a Worker secret, so deploys keep it) to drain the theatre.
// - "ok" otherwise.
//
// When the Worker's own daily request quota runs out, Cloudflare answers for it (no /info at all), which clients already
// treat as unavailable. Released clients treat any status other than "ok" as unusable for creating screens; joining
// screens on that theatre is unaffected.

export type TheatreStatus = "ok" | "degraded" | "quota_exhausted";

export const HEALTH = {
  /** Failures are counted over this window. */
  windowMs: 60_000,
  /** This many failures in the window, with no success since, is "degraded". */
  failures: 3,
  /** A quota error is reported for this long, unless a call succeeds after it. */
  quotaMs: 5 * 60_000,
} as const;

export interface Health {
  /** Times of recent failures (ms), oldest first. */
  failures: number[];
  /** When a call last failed with a quota error, or null. */
  quotaAt: number | null;
  /** Outcomes are numbered in order (the clock can't order two in the same millisecond). */
  seq: number;
  /** The numbers of the last failure, the last quota failure and the last success (0 = none). */
  failureSeq: number;
  quotaSeq: number;
  successSeq: number;
}

export const newHealth = (): Health => ({ failures: [], quotaAt: null, seq: 0, failureSeq: 0, quotaSeq: 0, successSeq: 0 });

/**
 * Cloudflare's free-plan limit errors ("Exceeded allowed … in Durable Objects free tier", daily limits) and a full
 * SQLite database (SQLITE_FULL: the free plan's storage cap). Matched loosely: the exact wording isn't documented.
 */
export function isQuotaError(e: unknown): boolean {
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /free tier|free plan|daily limit|exceeded (?:the |your )?(?:allowed|daily|account)|quota|SQLITE_FULL/i.test(text);
}

export function noteFailure(h: Health, e: unknown, now: number): void {
  h.failures = [...h.failures.filter((t) => now - t < HEALTH.windowMs), now];
  h.failureSeq = ++h.seq;
  if (isQuotaError(e)) {
    h.quotaAt = now;
    h.quotaSeq = h.seq;
  }
}

export function noteSuccess(h: Health): void {
  h.successSeq = ++h.seq;
}

/** The status to report now. `configured` is the THEATRE_STATUS setting, if any. */
export function status(h: Health, now: number, configured?: string): TheatreStatus {
  if (h.quotaAt !== null && now - h.quotaAt < HEALTH.quotaMs && h.successSeq < h.quotaSeq) return "quota_exhausted";
  if (configured === "quota_exhausted") return "quota_exhausted";
  if (configured === "degraded") return "degraded";
  const recent = h.failures.filter((t) => now - t < HEALTH.windowMs);
  if (recent.length >= HEALTH.failures && h.successSeq < h.failureSeq) return "degraded";
  return "ok";
}
