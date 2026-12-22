# 🎧 IEMunity

Frequency response comparison & hardware PEQ tool for IEMs and headphones — built with Electron + React. **Community-powered by IEMunity.**

Compare **12,000+ measurements** from the world's largest public databases, generate AutoEQ in one click, apply EQ system-wide through **Equalizer APO**, or write it directly to DSP dongles like the **CrinEar Protocol Max**.

![Version](https://img.shields.io/badge/version-1.9.1-blue) ![Platform](https://img.shields.io/badge/platform-Windows-lightgrey) ![License](https://img.shields.io/badge/license-MIT-green) [![CI](https://github.com/getnotroll-hub/iemunity/actions/workflows/ci.yml/badge.svg)](https://github.com/getnotroll-hub/iemunity/actions/workflows/ci.yml)

**[⬇ Download for Windows](https://github.com/getnotroll-hub/iemunity/releases/latest)** · [Quick start](#-quick-start) · [Report your dongle](https://github.com/getnotroll-hub/iemunity/issues/new?template=dongle-report.yml)

---

## 📸 Screenshots

**Compare IEMs against a target**, with a fit score for each.

![Two IEM frequency response curves against the Harman in-ear 2019 target](docs/screenshots/1-compare.png)

**One-click AutoEQ.** The filters appear as draggable points on the graph.

![AutoEQ filters applied to a curve so that it follows the target](docs/screenshots/2-autoeq.png)

**Write the EQ to a DSP dongle**, with a table of what is supported and what has been tested on real hardware.

![Device tab showing dongle connection, backup and supported devices](docs/screenshots/3-device.png)

---

## 🆕 What's new

**1.9.1**
- **Fixed: dongle pre-amp limit** — an extreme pre-amp value from an imported file could wrap around into a loud boost when written to a dongle; it is now limited to −30 … +10 dB. Please update from 1.9.0 and earlier.

**1.9.0**
- **Match left / right** — one click adds per-ear filters that even out the two sides of a measurement
- **Per-ear hearing test** — test each ear and apply a left / right balance that only turns the more sensitive ear down (not a medical test)
- **AutoEQ high cut** — choose the highest frequency AutoEQ may touch
- **Optional pre-amp for WalkPlay / Moondrop / KT Micro dongles** — experimental, off by default, not tested on real hardware

**1.8.4**
- **Fixed: manual pre-amp** — loading a preset or workspace no longer lets an old manual pre-amp come back on the next edit (which could cause clipping)
- **Fixed: profiles and sims** — a profile saved for another curve no longer writes into the current one, and saving a crossover sim keeps its EQ
- **Fixed: dongles** — automatic profile push skips a dongle that already holds the EQ; JDS Labs gets its unused bands cleared; the Device tab says when the pre-amp is not sent

**1.8.3**
- **oratory1990 IEMs** are now 711-class: they appear in *Rank vs target* and get a preference rating (saved favourites of these may need adding again)
- **Preference rating** is also shown with *Harman in-ear 2017-2*

**1.8.2**
- **Three new targets** — Harman in-ear 2017-2, oratory1990 in-ear and Diffuse field 5128 -1dB per octave (from AutoEq)
- **Fixed** — a target named *in-ear* is no longer treated as over-ear

**1.8.1**
- **Same IEM from another source or rig** can now be added, and each curve keeps its own EQ
- **AutoEQ** no longer returns "already matches" when the difference is far beyond the gain limit
- **A failed download** no longer loads another measurement of the same name
- **Import** — REW phase columns are skipped, the app's own CSV export reads back completely, `+` gains and JSON files with a byte-order mark work
- **Rank vs target** and **Find similar** use both channels, and left / right are averaged by frequency
- **Normalize** and **Target adj** are remembered between sessions

**1.8.0**
- **Preference rating for IEMs** — Harman in-ear PPR for 711-rig measurements with *Harman in-ear 2019* selected: score panel, *Rank vs target* (and its CSV) and EQ card
- **Over-ear PPR values change, mostly downwards** — the slope penalty was about 30% too small; it now matches AutoEq's formula
- **Scores before → after EQ** in the score panel; the *Deviation by band* table now includes your EQ
- **Simpler toolbar** — smoothing, overlays, export, EQ card and help are now under **More**
- **Dongle report form** on GitHub for the output of *Copy dongle report*

**1.7.0**
- **Left / right EQ** — each filter can apply to both ears, left or right. Works in the graph, audition and Equalizer APO; formats and dongles that cannot hold it say so instead of dropping filters
- **Average measurements** — Tools → combine several curves of the same IEM (same rig only)
- **Getting started guide** — three steps, shown once, closable
- **Copy dongle report** — Device tab: device details and recent messages, ready for a GitHub issue
- **EQ card shows the curve before EQ** as a dashed line
- **Hardening** — Chromium permission requests are limited to what the app uses, and imported URLs are size-limited
- **Moondrop Pull** keeps empty slots, so filters no longer move up (not tested on hardware)

**1.6.0**
- **Shareable EQ card** — *Copy EQ card* / *Card* in the toolbar (under *More* since 1.8.0) make one image with the graph after EQ, the filters, the fit score before and after, and a link to the project
- **Crashes fixed** — a broken share link, state file, saved session or phone book entry is now ignored instead of crashing the app or emptying the database
- **Dongle push** — FiiO dongles that disconnect after saving are no longer reported as a failed push (checked with a simulated device, not real hardware)
- **Equalizer APO live sync** now follows when you disable every filter
- **Also fixed** — double-clicking Play left a sound that could not be stopped; *Clear measurement cache* deleted the refreshed AutoEq index; curves shifted with *Normalize* off; *Unit Variance Compare* showed the wrong sign; export errors were silent; *Install & restart* appeared before the update was downloaded; L/R balance showed “R+0” before it was set

**1.5.0**
- **Device extras verified on hardware** — DAC filter, work mode, gain mode and mic gain on a CrinEar Protocol Max were read back, changed and restored (L/R balance has no read-back, so it stays unverified)
- **Push refuses out-of-range gain** — a filter outside the device gain range now stops the push with a message instead of being written unchecked (the old warning said it would be clamped, but nothing clamped it)
- **Linear-phase FIR export for Equalizer APO** — Tools → Export linear-phase FIR (WAV) writes a 4096-tap impulse response with the same magnitude as the EQ (checked within 0.5 dB, 40 Hz–15 kHz). Load it with a `Convolution: iemunity-fir.wav` line in config.txt. Not yet tried in Equalizer APO itself
- **Extra squig.link-style sites** — Library → Extra measurement sites: add an https address; it is checked for a real phone book before it is saved. Private, local and IP addresses are refused
- **Unused `protocol/` folder removed** (kept in git history)

**1.4.4** — AutoEQ now uses the connected dongle's band count by default. Before, the *Filters* slider stayed at 8 even on a 10-band dongle, so AutoEQ made 8 filters after you had pulled 10. The slider follows the dongle when it connects and can still be lowered. AutoEQ may return fewer filters than the slider when the remaining error is already small.

**1.4.3** — tidier UI: every feature now sits in its own bordered card (Library, Tools, EQ, Device and the tables under the graph), in both themes. Long labels wrap instead of overflowing the sidebar, which also removes the sideways scrollbar on the Device tab. No functional changes.

**1.4.2**
- **Dongle backup & restore** — the dongle's EQ is backed up automatically before every Push (Device tab → Dongle backup); restore from the list, or back up to / restore from a file
- **Profiles can push to the dongle** — tick *Dongle* on a profile: loading it also writes it to the connected dongle (after a backup, and skipped when the dongle already holds that EQ). With auto-switch this happens when the dongle is connected
- **Push is verified** — after writing, the app reads the dongle back (up to 3 attempts) and tells you if a slot still differs
- **Fixes found on a real Protocol Max**: Push left slots it did not write active (WalkPlay has no filter-count packet), so unused slots are now padded with neutral filters; Pull could silently return fewer filters when a reply was lost and shift the rest (it now re-requests, or refuses a partial result); two dongle operations could interleave (a real lock now serialises them)

**1.4.1** — the CrinEar Protocol Max is now confirmed on real hardware: Push and Pull were verified by reading the filters back from the device, and the Device tab lists it under “Tested on hardware”. No functional changes otherwise.

**1.4.0**
- **Profiles with auto-switch** — save an EQ with a match text (e.g. your DAC's name). When Windows' default output or a connected dongle matches, IEMunity loads that profile (optionally also writes it to Equalizer APO)
- **System tray + global hotkeys** (opt-in, Library → App settings) — keep running in the tray; `Ctrl+Alt+E` toggles the system EQ, `Ctrl+Alt+PgUp / PgDn` cycle profiles
- **Compare EQ** — overlay any preset, profile or device EQ against what you are editing now, with a filter-by-filter table
- **Device sync status** — after a Pull or Push, the Device tab tells you whether the dongle holds exactly your EQ, the same sound with a different layout, or something different
- **Import more EQ formats** — Equalizer APO `config.txt` (including `Filter: ON …` lines without numbers), Wavelet / JamesDSP `GraphicEQ` (fitted to parametric filters) and IEMunity JSON, next to AutoEq / Poweramp / Neutron
- **Your own rig compensation** — build a 5128 ↔ 711 correction from two measurements of the *same* IEM instead of relying on the rough built-in estimate
- **Plain-language band summary** under the deviation heatmap ("Bass +3.2 dB (extra bass); Treble −2.1 dB (dark / rolled-off)"). It is not a preference rating
- **Rank vs target filters** — restrict to your collection or favorites, filter by brand/source, cap by the price *you* entered in My Collection, take the Target adj sliders into account, export the ranking as CSV
- **Languages** — English, Bahasa Melayu, Bahasa Indonesia and 简体中文 now translate every panel and status message, not just the shell
- **Portable build** can now check for new versions (it opens the download page; it still cannot install updates itself)
- **Electron 33 → 45** (current Chromium security fixes)
- **Hardening & reliability** — strict Content-Security-Policy, sandboxed renderer, one app instance, a diagnostics log, no more silently swallowed errors, a FiiO "save to device" report that was not awaited (so failures looked like success), a crash when one source returned a malformed phone book, and a weekly CI check that the Crinacle / squig.link / AutoEq formats have not changed

**1.3.1** — fixes the AutoEq index refresh (GitHub truncates the repository listing, so it failed every time) and explains *why* a source is unreachable (DNS, timeout, rate limit, HTTP status); startup now says when sources could not be reached.

**1.3.0**
- **Equalizer APO, one click** — Tools → *Apply to Equalizer APO* writes `iemunity.txt` and a single `Include:` line to `config.txt` (original backed up once); optional live sync while you edit
- **Audition matches the graph** — an AudioWorklet runs the same biquads as the graph (Q-based shelves, LP / HP / notch included), so what you hear is what you see
- **Device-aware AutoEQ** — respects the connected dongle's filter count, gain range and filter types
- **LP / HP / notch filters**, 1/12–1/3 octave smoothing presets, keyboard control of EQ nodes
- **Interactive target editor**, **rank the database by target**, **per-band deviation heatmap**
- **REW / ARTA text import**, **PNG / PDF report**, **library backup & restore**, optional **Bahasa Melayu** interface shell
- **Fixed:** Crinacle 711 measurements failed to load (the site switched to tab-separated data)

**1.2.0** — undo/redo, real blind test, level-matched A/B, headroom & clipping prediction, squig.link share-link import, one-click multi-format export, collection tags/ratings, responsive layout, and a large bug-fix and UX pass.

Full notes for every version are on the [Releases](https://github.com/getnotroll-hub/iemunity/releases) page.

---

## ✨ Features

### 📊 Graph & Analysis
- **12,000+ measurements** from 30+ sources — Crinacle (711 + 5128 rigs), Super Review, oratory1990, squig.link partner sites (aftersound, precog, pw, kazi, rg, bedrock), Innerfidelity, Rtings, and more
- Multi-curve overlay (up to 10) with log-frequency axis, zoom/pan, crosshair inspector that stays accurate at any window size
- Frequency band labels (Sub-Bass → Air), A−B diff curves, unit variance bands, 1/12–1/3 octave smoothing
- **Fit score** against a target (RMS match, 40 Hz–10 kHz) and a **per-band deviation heatmap** showing where a curve is too hot or too cold
- **Harman predicted preference rating (PPR)** — over-ear rigs (Olive, Welti & McMullin 2013) and in-ear measurements from a 711 rig against *Harman in-ear 2019* or *2017-2*; shown in the score panel, in *Rank vs target* and, for IEMs, on the EQ card
- **Interactive target editor** — drag 16 control points on the graph, save as a custom target
- **Rank the database by target** and **Find Similar IEMs** (sampled scan with Stop and sample-size options)
- Rig-mismatch warning when 5128 and 711 curves are mixed
- Sound signatures (Warm, V-Shape, Basshead, Vocal Forward...) as AutoEQ targets
- Import your own measurements: CSV, JSON, **REW / ARTA text exports** (whitespace/tab/semicolon, comments, phase columns ignored), or a **squig.link share link** (`…squig.link/?share=A,B`)

### ⚡ EQ System
- **One-click AutoEQ** toward any target: bundled Harman, diffuse-field, JM-1, LMG and oratory1990 targets (from [AutoEq](https://github.com/jaakkopasanen/AutoEq), MIT), IEMs on your graph, sound signatures, custom targets
- **Device-aware AutoEQ** — stays within the connected dongle's filter count, gain range and shelf support
- **Hearing-aware AutoEQ** — weight EQ effort by your hearing test results
- Filter types: PK, low/high shelf, **low-pass, high-pass, notch**
- Interactive EQ nodes — drag on the graph, or focus one and use the arrow keys (Shift = bigger steps, Delete removes)
- **Match left / right** — one click adds per-ear filters that even out the two sides of a measurement
- **Undo / redo** (`Ctrl+Z` / `Ctrl+Y`) for every EQ edit
- Pre-amp: auto-calculated or manual, with a **headroom table** and **clipping prediction** for a loaded audio track
- **Audition engine** that matches the graph (AudioWorklet), with live updates while you edit — pink noise, tones, sweeps, audio files
- **Level-matched A/B** so the louder version doesn't win by default
- **Blind test** — EQ vs original with a p-value, or two IEMs with names hidden
- Opt-in 5128 ↔ 711 compensation for AutoEQ across rigs — a rough built-in estimate, or your own calibration built from two measurements of the same IEM
- **Import** AutoEq, Poweramp, Neutron, squig.link, Equalizer APO `config.txt`, Wavelet / JamesDSP `GraphicEQ` and IEMunity JSON
- **Compare EQ** — preset / profile / device EQ vs the one you are editing (overlay + filter table)

### 🖥 System-wide EQ (Equalizer APO)
- Tools → **Apply to Equalizer APO**: detects the install, writes `iemunity.txt` and one `Include: iemunity.txt` line, keeps your original `config.txt` backed up and byte-for-byte intact
- **Turn off** with one click, or **keep in sync** while you edit

### 🔌 Device PEQ (Hardware DSP Control)
Write parametric EQ directly to USB dongles via WebHID:

| Brand | Devices |
|---|---|
| **CrinEar** | Protocol Max |
| **WalkPlay DSP** | Moondrop Chu II/Quark2 DSP, Tanchjim Stargate/One/Bunny DSP, KiwiEars, TRUTHEAR KEYX, ddHiFi, and more |
| **FiiO / JadeAudio** | JA11, KA15, KA17, K17, BTR13, QX13 |
| **KT Micro** | Moondrop CDSP, KiwiEars Allegro, Tanchjim DSP |
| **Moondrop** | Rays, Marigold, FreeDSP, Moonriver 3, DAWN PRO2 |
| **Fosi Audio** | DS3 |
| **JDS Labs** | Element IV (serial) |

Device extras: DAC filter selection, gain mode, work mode, mic gain, L/R balance. Pushing reports real success or failure, detects unplugging, and refuses filter types the protocol cannot represent (LP/HP/notch).

### 🛠 Tools
- **Export for your player** — one click writes AutoEQ/Poweramp/Neutron, Wavelet/JamesDSP (GraphicEQ), Equalizer APO/Peace, squig.link and JSON files into a folder
- **Crossover simulator** — blend sub-bass from one IEM with another's tuning
- **Hearing test** — find your thresholds, save profile for EQ weighting; test each ear and apply a left / right balance (not a medical test)
- **Amp power calculator** — with IEM spec lookup for popular models
- Unit variance compare — see how much units of the same IEM differ

### 💾 Convenience
- Session auto-restore, workspace presets, EQ presets per IEM
- **My Collection** — tags, 1–5 star ratings, notes, filter/sort, and *Auto-tag* from the frequency response
- **PNG / PDF report** — graph, band levels, fit scores and your EQ on one page
- **EQ card** — a ready-to-post image of your EQ: copy it to the clipboard or save it as PNG
- **Left / right EQ** and **measurement averaging**
- **Library backup & restore** — favorites, collection, presets, targets, workspaces and settings in one file
- Share links — full curve + EQ state in one base64 string
- Light/dark themes + accent colors, resizable sidebar, layout that adapts to small windows
- Interface language: English, Bahasa Melayu, Bahasa Indonesia or 简体中文
- Profiles that switch automatically per output device / dongle, optional tray icon and global hotkeys
- Offline mode — the database caches locally after the first successful load or refresh
- Auto-update via GitHub Releases

---

## 📥 Download

Go to the [**latest release**](https://github.com/getnotroll-hub/iemunity/releases/latest) and grab:

- **`IEMunity-Setup-<version>.exe`** — installer (recommended). Upgrades an existing install and keeps your saved data.
- **`IEMunity-Portable-<version>.zip`** — portable, no install needed. Extract anywhere and run `IEMunity.exe`. It does not auto-update.

> ⚠ Windows SmartScreen may warn "unknown publisher" (no code-signing cert). Click **More info → Run anyway**.

> If you are still on 1.1.0, install the new version manually once. Later updates can be automatic.

---

## 🚀 Quick Start

### 1. Compare IEMs
1. Open the **Database** tab, search any IEM (e.g. "Tangzu Wan'er")
2. Click models to add them to the graph
3. Toggle **Normalize** to align curves and compare; pick a **Target** to see fit scores and the deviation heatmap

### 2. AutoEQ your IEM
1. In the **EQ** tab, choose the curve under **Apply EQ to**
2. Choose a target:
   - Another IEM on your graph ("EQ toward this IEM")
   - Harman in-ear 2019 (match your measurement's rig!)
   - A sound signature or your own custom target
3. Click **⚡ AutoEQ** — filters + pre-amp are generated
4. Fine-tune by **dragging the yellow EQ nodes** on the graph; `Ctrl+Z` undoes
5. Press **▶ Play** and use **A/B compare** (level-matched) to hear the difference

### 3. Use the EQ
- **Whole PC:** Tools → **Apply to Equalizer APO** (needs [Equalizer APO](https://sourceforge.net/projects/equalizerapo/) installed)
- **Dongle:** Device tab → **🔌 Connect USB (HID)** → **⬆ Push to device**. Works on phone/PC/tablet — anything the dongle is plugged into
- **Other players:** Tools → **Export for your player**

---

## ⌨ Keyboard Shortcuts

Press `?` in the app for the full list.

| Key | Action |
|---|---|
| `S` / `Ctrl+S` | Export graph as PNG |
| `D` | Toggle A−B diff |
| `L` | Toggle curve labels |
| `I` | Toggle inspector |
| `U` | Toggle unit variance |
| `H` | Hide last visible curve |
| `+` / `-` | Zoom in / out |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo EQ changes |
| Arrows (EQ node focused) | Move the node — `Shift` for bigger steps, `Delete` removes it |
| `Esc` | Close menu / dialog |
| Scroll / Drag | Zoom / pan on the graph |
| Right-click | Add EQ node, set target, pin curve |
| `Ctrl+Alt+E` *(global, opt-in)* | Toggle the system EQ (Equalizer APO) |
| `Ctrl+Alt+PgUp` / `PgDn` *(global, opt-in)* | Next / previous profile |

---

## 📊 Data Sources & Credits

This tool fetches measurement data on-demand from publicly available sources. All measurement data belongs to its respective owners:

- **Crinacle** measurements — [crinacle.com](https://crinacle.com)
- **AutoEq database** by Jaakko Pasanen — [github.com/jaakkopasanen/AutoEq](https://github.com/jaakkopasanen/AutoEq) (Super Review, oratory1990, Kazi, Fahryst, Filk, Harpo, HypetheSonics, kr0mka, Jaytiss, RikudouGoku, Ted's Squig Hoard, ToneDeafMonk, DHRME, and more)
- **squig.link partner sites** — aftersound, precog, pw, kazi, rg, bedrock
- **Device PEQ protocols** — based on the open-source [devicePEQ plugin by Pragmatic Audio](https://eq.hangout.audio) (used at eq.hangout.audio)
- **Equalizer APO** — [equalizerapo.sourceforge.io](https://equalizerapo.sourceforge.io/)
- **Preference models** — Harman over-ear and in-ear (Olive et al.), implemented with the constants and frequency grids of [AutoEq](https://github.com/jaakkopasanen/AutoEq)
- Graph tool inspiration — [graph.hangout.audio](https://graph.hangout.audio), [squig.link](https://squig.link), [CrinGraph by mlochbaum](https://github.com/mlochbaum/CrinGraph)

**Note:** Crinacle headphone (GRAS/EARS) data requires a premium subscription and is intentionally not included.

---

## 🧭 Limitations

Honest notes on what is and is not covered:

- **The preference rating is narrow.** The IEM number appears only for 711-rig measurements with *Harman in-ear 2019* or *2017-2* selected (not 5128, not imported curves), and ignores *Target adj*. It predicts what listeners on average prefer, not what you will. Otherwise use the RMS *fit score*.
- **The 5128 ↔ 711 compensation is a rough estimate** (about ±4 dB at most), not calibration data. Verify by ear.
- **Hardware coverage depends on the protocol tables.** Device support is ported from open-source protocols; behaviour on real hardware was not re-verified for every device in recent releases.
- **Equalizer APO integration is Windows-only** and relies on APO resolving `Include: iemunity.txt` relative to its config folder. Writing to Program Files may need permission; the app tells you if Windows denies it.
- **Translations are hand-written, not exhaustive.** Panels, buttons, hints and the common status messages are covered; rare error texts, device names and anything coming from a data source stay in English. Indonesian and Chinese in particular would benefit from a native-speaker review.
- **Separate left and right filters** work in the app and Equalizer APO only: the dongle protocols and most export formats here write one EQ for both ears.
- **Only one dongle has been verified on real hardware:** the CrinEar Protocol Max (WalkPlay protocol, `3302:43CC`) — Push and Pull were confirmed by reading the filters back from the device. Every other brand shows “no report yet” in the Device tab; byte-level tests only guard against *accidental changes* to the packets, they cannot prove a protocol is right. Reports for other dongles are welcome.
- **Auto-switch needs readable output names.** If Windows hides audio output names from the app, only USB dongles can trigger a profile (the Library tab says so).
- **The database has no prices.** “Max price” in *Rank vs target* only uses prices you enter in My Collection.
- **The installer is not code-signed**, and the portable build does not auto-update.
- **A source can be offline.** If a refresh reports problems, the message names the cause for each source (DNS, timeout, rate limit, HTTP status); cached data is kept.

---

## ⚠ Disclaimer

This tool is for educational and personal use. EQ adjustments affect perceived sound only and cannot "fix" hearing loss — consult an audiologist for hearing concerns. Start playback at a low volume: EQ boosts and pink noise can be louder than they look. Device PEQ writing and Equalizer APO config changes are done at your own risk; the authors are not responsible for device damage or audio configuration problems.

---

## 🛠 Development

```bash
npm install
npm run dev      # development with hot reload
npm run build    # production build
npm test         # unit tests (vitest)
npm run check:sources   # live check that Crinacle / squig.link / AutoEq data formats still parse
npm run e2e      # end-to-end smoke test of the built app (Windows; temp folders only, never a real APO install)
npm run lint     # ESLint (undefined identifiers and JSX)
npm run dist     # build installer (.exe)
```

**Stack:** Electron 45 · React 18 · Vite · WebHID / Web Serial · Web Audio (AudioWorklet)

**CI:** every pull request runs lint, tests and a build ([workflow](.github/workflows/ci.yml)). A weekly [data-source check](.github/workflows/sources.yml) parses real measurements from every source with the app's own parsers.

**Code map:** `src/main` (Electron main: data fetching, Equalizer APO, tray, updater) · `src/renderer/src` (React UI; `hooks/` and `components/` hold the pieces split out of `App.jsx`; `devicePackets.js` builds the dongle packets; `lang/table.js` is the single translation table) · the device protocols live in `DevicePanel.jsx` + `devicePackets.js` (the earlier unused `protocol/` copy was removed; it is still in git history).

**Releases:** bump `version` in `package.json`, merge to `main`, then push a tag:

```bash
git tag -a vX.Y.Z -m "IEMunity vX.Y.Z" && git push origin vX.Y.Z
```

The [release workflow](.github/workflows/release.yml) builds the installer and portable zip and publishes the GitHub Release. Optional `CSC_LINK` / `CSC_KEY_PASSWORD` repository secrets enable code signing.

**Testing the Equalizer APO integration:** set `IEMUNITY_APO_DIR` to a scratch folder that contains a `config.txt` so tests never touch a real install.

---

## 📄 License

MIT — see [LICENSE](LICENSE)
