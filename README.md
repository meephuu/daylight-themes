# Daylight themes

The themes in Daylight's Marketplace (Settings > Appearance > More from Marketplace). Daylight reads this repo
live, so a theme pushed here shows up in the app without an app update.

## Add a new theme

1. Make a folder named after the theme's id: lowercase letters, digits and dashes, up to 40 characters.
   Don't use `bright`, `sky` or `dark` (those are built in).
2. Put the theme's files in it, plus a `theme.json` (see below).
3. Add the id to `themes` in `catalog.json`. The Marketplace lists themes in that order.
4. Push to `main`. The Marketplace shows it the next time it opens.

To change a theme, edit its files and **raise `version`** in its `theme.json`. Daylight then shows
**Update** on its Marketplace card. Without a higher version, copies that are already downloaded keep the old files.

To take a theme out of the Marketplace, remove its id from `catalog.json`. Copies that are already
downloaded keep working.

## theme.json

```json
{
  "format": 1,
  "id": "koi",
  "version": 1,
  "name": "Koi pond",
  "note": "Koi that wander, and come to your cursor",
  "icon": "fish",
  "preview": "preview.jpg",
  "scene": "index.html",
  "video": "pond.mp4",
  "files": ["index.html", "scene.js", "preview.jpg"],
  "colors": {
    "day": { "top": "#1a5039", "mid": "#235f45", "low": "#2b6b4e", "bottom": "#1d553c", "accent": "#96d46c" },
    "night": { "accent": "#86cdb0" },
    "golden": { "accent": "#f3a35c" }
  },
  "glass": { "glass-fill": "rgb(7 30 22 / 0.46)", "foreground": "#eef7f0" }
}
```

| Field | Needed | What it is |
|---|---|---|
| `format` | yes | Always `1`. |
| `id` | yes | The same as the folder's name. |
| `version` | yes | A whole number from 1. Raise it to offer an update. |
| `name` | yes | The card's title, up to 40 characters. |
| `note` | | The card's one line, up to 80 characters. |
| `icon` | | One of `fish`, `waves`, `droplets`, `leaf`, `flower`, `trees`, `mountain`, `snowflake`, `flame`, `sparkles`, `star`, `moon`, `sun`, `cloud`, `palette`, and from Daylight 2.10.3 `crown`, `gem`, `box`, `shell`. Any other name gets `palette`. |
| `files` | yes | Every file Daylight downloads, as paths inside the folder (subfolders are fine). Leave out `theme.json`. Up to 64 files, each up to 80 MB. |
| `preview` | | A picture for the card, 16:10 (e.g. 1280×800 JPG). Daylight darkens it for the night itself. Must also be in `files`. |
| `scene` | | An HTML page drawn full-window behind the glass (see Scenes). Must also be in `files`. |
| `ink` | | `"dark"` for a light theme (a bright scene, like Emperor's white marble): Daylight leaves off its dark styles, so the glass is white and all text, including text set straight on the scene (the clock, the greeting, page titles), is dark. Give `glass` light fills and a dark `foreground` / `muted-foreground` to match. Needs Daylight 2.10.2 or later. Leave it out for the usual dark glass and light ink. |
| `allDay` | | `true` for a theme that looks the same at every hour: Daylight always sends the scene the midday light (`day` 1, `warm` 0), uses only `colors.day`, and doesn't darken the card at night. Needs Daylight 2.10.2 or later. |
| `songTint` | | `true` when the scene takes on the playing song's colour itself (the `music` message). The Music page then leaves out its album-colour wash, which would only cover the scene's own colour. |
| `video` | | A video drawn full-window behind the glass: one file (`"pond.mp4"`), or one for the day and one for the night (`{ "day": "day.mp4", "night": "night.mp4" }`). Must also be in `files`. |
| `colors.day` | yes | Five hex colours (`#rrggbb`). `top`, `mid`, `low` and `bottom` take the place of the sky's colours (they tint the app's glass and charts, and are the background when there is no scene or video). `accent` is the app's one accent colour. |
| `colors.night` | | The same keys, any of them. If a colour is missing, Daylight uses a much darker, slightly blue version of the day colour. |
| `colors.golden` | | `accent` only: the accent around sunrise and sunset. |
| `glass` | | The glass and ink colours: CSS custom properties without the `--`. Allowed: `background`, `foreground`, `card`, `card-foreground`, `popover`, `popover-foreground`, `primary`, `primary-foreground`, `secondary`, `secondary-foreground`, `muted`, `muted-foreground`, `accent`, `accent-foreground`, `border`, `input`, `glass-fill`, `glass-fill-strong`, `glass-edge`, `glass-rim`, `glass-shadow`, `glass-well`, `sidebar-foreground`, `sidebar-primary`, `sidebar-primary-foreground`, `sidebar-accent`, `sidebar-accent-foreground`, `sidebar-border`. Values are colours or shadows only (no `url()`). Anything else is ignored. Without `glass` the theme uses the Sky theme's glass. |

The day, night and golden colours blend with the real sun over Bangkok, as the sky does.

## Videos

- MP4 (H.264) or WebM. The video is muted, loops and is cropped to fill the window, so make it loop cleanly
  and keep the important part in the middle.
- Keep it calm: the app's panes sit on top of it. Aim for 1080p and well under 80 MB.
- It pauses while the window is hidden. With Animations off it shows its first frame, so make that frame a good one.

## Scenes

A scene is a page that runs in a sandboxed frame behind the glass: scripts only, with no access to the app,
its data or its storage. Load everything from the theme's own folder (relative paths), so the theme also works
offline. It never gets the mouse directly. Daylight sends it
messages instead (`window.addEventListener("message", ...)`):

| Message | When |
|---|---|
| `{ type: "light", day, warm }` | At the start, and whenever the light changes. `day` goes from 0 (night) to 1 (full day). `warm` goes from 0 to 1 for the golden hour. |
| `{ type: "motion", reduce }` | At the start, and whenever Settings changes. `reduce: true`: draw one still frame and stop animating. |
| `{ type: "pointer", x, y }` | The cursor moved (window pixels), at most once a frame. |
| `{ type: "leave" }` | The cursor left the window, or the window lost focus. |
| `{ type: "tap", x, y }` | A click on bare background (not on a pane, button or the sidebar). |
| `{ type: "music", color }` | At the start, and whenever it changes: the playing song's accent colour (a CSS colour such as `hsl(210 64% 72%)`) while the Music page's sky tint is on and a song plays, otherwise `null`. Needs Daylight 2.9.2 or later. |
| `{ type: "beat", level }` | Once a frame while a song plays with "Pulse with the music" on (and Animations on): the beat, 0 to 1. `0` when it stops. Needs Daylight 2.9.2 or later. |

When the scene is ready to receive messages, it should send `window.parent.postMessage({ type: "ready" }, "*")`.
Daylight then sends the light and the motion setting again.

Keep scenes light. Use `requestAnimationFrame` (it stops by itself while the window is hidden), cap the frame
rate at 60fps and draw heavy layers at a lower resolution. `koi/scene.js` is a worked example: WebGL water,
then a 2D canvas for the koi and lily pads.

## Trying a theme before pushing it

In a dev build of Daylight (`pnpm tauri dev`), serve this folder locally with CORS on, for example
`npx http-server -p 8765 --cors -c-1`. Then run this in the dev app's console:

```js
localStorage.setItem("theme-source", "http://localhost:8765/"); location.reload();
```

The Marketplace now reads the local folder. To go back to this repo, run `localStorage.removeItem("theme-source")`.
The installed app always reads this repo.
