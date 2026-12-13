# Shared track-matching vectors (C-12.18)

Language-neutral cases for **tracks for everyone** (feature `tracks.control`, wiki
[docs](https://github.com/Sriharan-S/kino-enhanced/wiki/docs) §13.8 and wiki Reference-Subtitles-View-and-Storage §3.4):
how a track described by the setter's player is found among this device's tracks. Viewers' copies of a file can differ
(another release, other tracks, another order), so every client must pick the same track for the same description.
Every client runs every file in its own tests and must match it (Windows: `tests/Kino.Core.Tests/TrackVectorTests.cs`).

Changing a vector changes behaviour: update the spec and wiki Reference-Subtitles-View-and-Storage §3.4 in the same
change, and every client. The theatre doesn't read these files (it only validates and stores descriptions), so changes
here don't deploy the theatres (`.github/workflows/ci.yml`, "What changed").

## Files

One JSON file per group of cases; `id` is the file name without `.json`.

| File | Kind | What |
|---|---|---|
| `norm.json` | `norm` | Language tags: primary subtag, lower case, ISO 639-2 (B and T) → 639-1, `und`/`mul`/`zxx`/empty → no language |
| `label.json` | `label` | `title · LANG · codec · {n} ch`, `Forced`, `Track {index}`, `Off` |
| `match-eng-en.json` | `match` | `eng` against `en`, `jpn` against `ja`, `pt-BR` against `por`; a language this copy lacks |
| `match-retitled.json` | `match` | Same language, other titles; titles compared without case and runs of whitespace; Off |
| `match-reordered.json` | `match` | Another release with the tracks in another order |
| `match-no-language.json` | `match` | Tracks without a language: by title, else by index |
| `match-ties.json` | `match` | Equal scores to the lowest index; fields count only when both sides have them |
| `allowed.json` | `allowed` | A lock's allowed set: the union of the matches (+ Off); nothing matched → the lock doesn't apply |

## Format

```text
{
  "format": "kino-track-vector", "version": 1, "id": "match-ties",
  "title": "…", "spec": ["docs §13.8 Matching 4"],
  "kind": "norm" | "label" | "match" | "allowed",
  "tracks": [Track, …],          // match and allowed: this device's tracks of one kind (index 1-based, in order)
  "cases": [ … ]
}
Track = { index, lang?, title?, codec?, channels?, forced? }   // as in protocol README §4.6 / Item.tracks
```

Cases by kind:

- `norm`: `{ "tag": string | null, "expect": string | null }`: the normalised primary language (null: no language).
- `label`: `{ "track": Track | "off", "expect": string }`.
- `match`: `{ "want": Track | "off", "expect": index | "off" | null }`: the index of the matching track, `"off"` for Off,
  null for no match.
- `allowed`: `{ "allowed": (Track | "off")[], "expect": { "indexes": [index, …] (ascending), "off": bool } | null }`:
  null when the lock doesn't apply on this device.

## The rules (docs §13.8)

```
norm(tag)   = primary subtag, lower case; ISO 639-2 (B or T) → ISO 639-1 where one exists; und/mul/zxx/"" → none
candidates  = R.lang ? tracks where norm(lang) == norm(R.lang)
                       or, if there are none, tracks with no language and title ≈ R.title
            : R.title ? tracks with title ≈ R.title          # ≈: case-insensitive, whitespace runs collapsed, trimmed
            : tracks with index == R.index
score(t)    = 4·[title ≈] + 2·[codec equal, case-insensitive] + 2·[channels equal] + 1·[forced equal]
              + 1·[full lang tag equal, case-insensitive, after norm of the primary subtag] + 1·[index equal]
              (a term counts only when both sides have the field)
match(R)    = "off" if R == "off"; else the highest score, ties → lowest index; none → no match
allowedSet  = ∪ match(e) for e in allowed (+ Off if "off" in allowed); empty → the lock doesn't apply here
```
