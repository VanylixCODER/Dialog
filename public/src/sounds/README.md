# Sounds

Drop a file here named after a slot and Dialog plays it instead of the built-in tone.
Push to `main` and it's live after the deploy. No code change is needed, because the server
lists this folder at `/src/sounds/manifest.json`.

- **Name** = the slot name below + an extension: `.mp3`, `.ogg`, `.wav`, `.m4a` or `.webm`.
  Lowercase letters, digits, `_` and `-` only (e.g. `mic_off.mp3`). If a slot has two
  formats, the first one listed alphabetically wins, so keep one file per slot.
- **Slots without a file** keep the built-in synth tone (or stay silent where noted).
- **One-shots** are decoded up front, so they play instantly. Keep them short (under ~1.5 s)
  and small (under ~100 KB). Trim the leading silence, or the sound will feel late.
- **Loops** (`ringtone`, `ringback`) stream and repeat. Make them loop cleanly.

| Slot | When it plays | If the file is removed |
|---|---|---|
| `ringtone` | Incoming call (loops until answered/dismissed) | `public/ringtone.mp3` |
| `ringback` | Outgoing call: you're alone in a DM call waiting for them to pick up (loops, max 60 s) | soft dual tone every 3 s |
| `message` | New message in an open or unmuted chat | beep |
| `mention` | You were @-mentioned / pinged | higher beep |
| `call_start` | You joined a call | rising 3-note chime |
| `call_end` | You left / the call ended | falling 2-note chime |
| `user_join` | Someone joined the call you're in | 2-note up |
| `user_leave` | Someone left the call you're in | 2-note down |
| `mic_on` | You unmuted your mic | click |
| `mic_off` | You muted your mic | lower click |
| `deafen_on` | Headphones off (you deafened) | 2-note down |
| `deafen_off` | Headphones back on (undeafened) | 2-note up |
| `camera_on` | You turned your camera on | silent |
| `camera_off` | You turned your camera off | silent |
| `screen_start` | You started sharing your screen | 2-note up |
| `screen_stop` | You stopped sharing your screen | 2-note down |

Deafening also mutes your mic, but only the deafen sound plays, not both.

## The sound set

Dialog's own NES-style sounds, with notes from the ringtone's melody (`ultrabox/ringtone.mid`): `ringtone`,
`ringback`, `call_start`, `call_end`, `message`, `mention`, `user_join`, `user_leave`. The owner wants these kept.

The rest (`mic_*`, `deafen_*`, `camera_*`, `screen_*`) are rendered from [Bencho](https://bencho.dev/sounds)'s
free sounds (MIT, see `beta/src/bencho/NOTICE.md`). Recipe, pitch and loudness are the table in
`scripts/render-sounds.mjs`. Change it there and run `node scripts/render-sounds.mjs`.

The beta also plays a few quiet interface sounds live (switches, sending, reactions) from the same
recipes; those are in `beta/src/lib/sound.ts` (`ui`) and have their own switch in Settings.
`ultrabox/` keeps the older projects.
