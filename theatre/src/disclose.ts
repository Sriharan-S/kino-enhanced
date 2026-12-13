// What a screen tells whom: the invite code per recipient (C-6.11) and the lobby's "now playing" (C-4.8).
// Pure functions, unit tested; the Screen DO applies them.
import type { Item, ScreenInfo, Visibility, YouTubeQuality } from "./protocol";

export interface Disclosable {
  code: string;
  name: string;
  visibility: Visibility;
  hidden: boolean;
  maxViewers: number;
  showDevices: boolean;
  autoAdvance: boolean;
  bufferingPolicy: "keep" | "wait";
  showNowPlaying: boolean;
  youtubeQuality: YouTubeQuality;
}

/**
 * Screen info for one viewer. With `screen.invite` they get the screen's current code. Without it they get `knownCode`,
 * the code they already have (the one they connected with, or the last one they were given while they had the
 * permission), never a newer one: a regenerated code reaches only those allowed to share it. The released clients use
 * `code` to reconnect and for subtitle requests, so it is always a code that still reaches this screen for its members
 * (retired codes keep routing for members; see the Lobby), never empty.
 */
export function screenInfoFor(s: Disclosable, canInvite: boolean, knownCode: string): ScreenInfo {
  return {
    code: canInvite ? s.code : knownCode,
    name: s.name,
    visibility: s.visibility,
    hidden: s.hidden,
    maxViewers: s.maxViewers,
    showDevices: s.showDevices,
    autoAdvance: s.autoAdvance,
    bufferingPolicy: s.bufferingPolicy,
    showNowPlaying: s.showNowPlaying,
    youtubeQuality: s.youtubeQuality,
  };
}

/** The lobby's "now playing" title: only when the host turned it on and the screen is public; never for private ones. */
export function nowPlayingTitle(s: { showNowPlaying: boolean; visibility: Visibility }, item: Item | null): string | null {
  return s.showNowPlaying && s.visibility === "public" && item ? item.name : null;
}

/** How a name change shows in chat. Muted viewers' changes aren't announced (chat would otherwise carry their text). */
export function renameNotice(oldName: string, newName: string, muted: boolean): string | null {
  return muted || oldName === newName ? null : `${oldName} is now called ${newName}`;
}
