# Blind UI review 1 (2026-12-04)

Two reviewers with no knowledge of Kino rated screenshots of the player only (inside a screen). They saw the images and
nothing else: no code, no docs, no brief.

| Set | Shots | Overall |
|---|---|---|
| `web-before/` (the deployed first Phase 23 pass, commit 93a1ebe) | 33: desktop 1440×900 and phone 390×844, dark and light | 5/10 |
| `windows-before/` (the Windows relayout, commit 667f53d) | 7 states of one 1280×800 window | 5/10 |
| `web-after/` | the same 33 states after the fixes | not re-rated |

Windows after-shots weren't taken: the desktop was locked when the fixed build was ready. The Windows fixes are
checked by the build, the unit tests and code review, not by screenshots and not by hand.

Each finding was checked against the screenshots and the code before anything changed. The list of what was fixed and
what was kept (with the reason) is in the wiki: Reference-Player-Layout, "Blind UI review, 2026-12-04".

The worst problems found, all fixed:

- Web popovers piled up (Subtitles behind Picture and sound), stayed open under dialogs, and ran off the top of a phone.
- Web chat box below the fold on a phone; the ready-check tally unreadable; a blank chip in the control bar.
- Windows flyouts ran out of the window and over its title bar; headings shown twice in the side panel; a "Resumed at"
  notice that contradicted the playhead.

Shots: `web-*` by `kino-enhanced-web/scripts/screens.mjs` (headless, a live theatre, a generated clip); `windows-*`
by a scratch script that starts Kino with a generated test clip and presses the rail and bar buttons through UI
Automation.
