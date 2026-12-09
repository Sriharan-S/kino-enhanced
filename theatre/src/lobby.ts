// LobbyDO: one per theatre. Maps screen codes to screens and holds the lobby listing.
import { DurableObject } from "cloudflare:workers";
import type { Visibility } from "./protocol";

export interface Listing {
  code: string;
  name: string;
  visibility: Visibility;
  hidden: boolean;
  viewers: number;
  maxViewers: number;
  host: string | null;
  /** The current item's title, when the host shows it and the screen is public (C-4.8); else null. */
  nowPlaying: string | null;
}

export interface ResolvedScreen {
  screenId: string;
  listing: Listing;
}

export class LobbyDO extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS screens (
      code TEXT PRIMARY KEY,
      screen_id TEXT NOT NULL,
      name TEXT NOT NULL,
      visibility TEXT NOT NULL,
      hidden INTEGER NOT NULL,
      viewers INTEGER NOT NULL,
      max_viewers INTEGER NOT NULL,
      host TEXT,
      updated INTEGER NOT NULL
    )`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS creations (who TEXT NOT NULL, at INTEGER NOT NULL)");
    // Codes a screen had before it was regenerated. They no longer resolve (old links stop working), but they still route
    // a member's reconnect and subtitle requests, because viewers without screen.invite never get the new code (C-6.11).
    this.sql.exec("CREATE TABLE IF NOT EXISTS retired (code TEXT PRIMARY KEY, screen_id TEXT NOT NULL)");
    try {
      this.sql.exec("ALTER TABLE screens ADD COLUMN now_playing TEXT"); // added for C-4.8
    } catch {
      /* the column exists */
    }
  }

  private taken(code: string): boolean {
    return (
      this.sql.exec("SELECT 1 FROM screens WHERE code = ?", code).toArray().length > 0 ||
      this.sql.exec("SELECT 1 FROM retired WHERE code = ?", code).toArray().length > 0
    );
  }

  /**
   * Screen-creation limit per address (`who` is a salted hash, never the address itself). Returns false when over the limit.
   */
  allowCreate(who: string, now: number, limit: { count: number; windowMs: number }): boolean {
    this.sql.exec("DELETE FROM creations WHERE at < ?", now - limit.windowMs);
    const n = Number(this.sql.exec("SELECT COUNT(*) AS n FROM creations WHERE who = ?", who).one().n);
    if (n >= limit.count) return false;
    this.sql.exec("INSERT INTO creations VALUES (?, ?)", who, now);
    return true;
  }

  /** Registers a new screen. Returns false if the code is already taken (caller retries with a new code). */
  register(screenId: string, listing: Listing): boolean {
    if (this.taken(listing.code)) return false;
    this.sql.exec(
      "INSERT INTO screens (code, screen_id, name, visibility, hidden, viewers, max_viewers, host, updated, now_playing) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      listing.code,
      screenId,
      listing.name,
      listing.visibility,
      listing.hidden ? 1 : 0,
      listing.viewers,
      listing.maxViewers,
      listing.host,
      Date.now(),
      listing.nowPlaying,
    );
    return true;
  }

  resolve(code: string): ResolvedScreen | null {
    const row = this.sql.exec("SELECT * FROM screens WHERE code = ?", code).toArray()[0];
    return row ? { screenId: String(row.screen_id), listing: toListing(row) } : null;
  }

  /** The screen a WebSocket or subtitle request goes to: its current code, or one it had (members only; the screen checks). */
  route(code: string): string | null {
    const found = this.resolve(code);
    if (found) return found.screenId;
    const row = this.sql.exec("SELECT screen_id FROM retired WHERE code = ?", code).toArray()[0];
    return row ? String(row.screen_id) : null;
  }

  update(code: string, patch: Partial<Omit<Listing, "code">>): void {
    const cur = this.resolve(code);
    if (!cur) return;
    const l = { ...cur.listing, ...patch };
    this.sql.exec(
      "UPDATE screens SET name = ?, visibility = ?, hidden = ?, viewers = ?, max_viewers = ?, host = ?, now_playing = ?, updated = ? WHERE code = ?",
      l.name,
      l.visibility,
      l.hidden ? 1 : 0,
      l.viewers,
      l.maxViewers,
      l.host,
      l.nowPlaying,
      Date.now(),
      code,
    );
  }

  /** Moves a screen to a new code (regenerate). Returns false if the new code is taken. */
  recode(oldCode: string, newCode: string): boolean {
    if (this.taken(newCode)) return false;
    const cur = this.resolve(oldCode);
    if (!cur) return false;
    this.sql.exec("UPDATE screens SET code = ?, updated = ? WHERE code = ?", newCode, Date.now(), oldCode);
    this.sql.exec("INSERT OR REPLACE INTO retired VALUES (?, ?)", oldCode, cur.screenId);
    return true;
  }

  remove(code: string): void {
    this.sql.exec("DELETE FROM retired WHERE screen_id IN (SELECT screen_id FROM screens WHERE code = ?)", code);
    this.sql.exec("DELETE FROM screens WHERE code = ?", code);
  }

  /** Lobby listing: everything except hidden private screens. */
  list(): Listing[] {
    return this.sql
      .exec("SELECT * FROM screens WHERE NOT (visibility = 'private' AND hidden = 1) ORDER BY viewers DESC, updated DESC LIMIT 200")
      .toArray()
      .map(toListing);
  }
}

function toListing(row: Record<string, SqlStorageValue>): Listing {
  return {
    code: String(row.code),
    name: String(row.name),
    visibility: row.visibility === "private" ? "private" : "public",
    hidden: row.hidden === 1,
    viewers: Number(row.viewers),
    maxViewers: Number(row.max_viewers),
    host: row.host === null ? null : String(row.host),
    nowPlaying: row.now_playing === null || row.now_playing === undefined ? null : String(row.now_playing),
  };
}
