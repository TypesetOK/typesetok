<p align="center">
  <img src="assets/icon.png" alt="TypesetOK Icon" width="128" height="128" />
</p>

<h1 align="center">TypesetOK (TOK)</h1>

<p align="center">
  <strong>Desktop Publishing Software for Hebrew, Multi-Stream Sacred Texts, and Print-Ready Books</strong>
</p>

<p align="center">
  <strong>Current Version: v0.76.1</strong> •
  <a href="https://github.com/TypesetOK/typesetok/releases">Download</a> •
  <a href="#features">Features</a> •
  <a href="#installation">Installation</a> •
  <a href="#building-from-source">Build from Source</a> •
  <a href="#license">License</a>
</p>

<p align="center">
  <strong>English</strong> • <a href="./README.he.md">עברית (Hebrew)</a>
</p>

<p align="center">
  <img src="assets/logo.jpg" alt="TypesetOK Official Logo" width="640" />
</p>

---

**TypesetOK (TOK)** is a desktop publishing (DTP) application for Windows designed for Hebrew typography, bilingual/bidirectional texts, and complex multi-stream book layouts. Whether you are typesetting a novel, an academic edition, a *Shu"t* (Responsa), *Mikraot Gedolot*, or a Talmudic *Tzurat HaDaf*, TypesetOK gives you precise page control and print-ready PDF output locally without requiring cloud services (with optional AI assistant and external translation API integrations).

---

## Features

### Hebrew & Bidirectional Typography
- **Full RTL & Bidi Support:** Accurate handling of right-to-left Hebrew alongside embedded left-to-right text.
- **Niqqud & Biblical Cantillation (*Te'amim*):** Proper mark positioning for vocalized texts, Masoretic marks, and biblical editions.
- **Offline Hebrew Vocalizers (*Nakdan* v2 & *Nakdimon*) & Font Nikud Transfer:** Built-in rule- and lexicon-based *Nakdan* engine with interactive disambiguation and special Hebrew marks, alongside the offline neural **Nakdimon** vocalizer (ONNX Runtime WebAssembly worker) — both work completely offline. Includes a font niqqud/*te'amim* transfer planner, overlap scanner, and derived TTF builder (`nikud_build`) that copies missing marks with GDEF/GPOS positioning.
- **Hebrew Justification & Numbering:** Balanced line justification including letter elongation (*Ahaltaram*) and `jalt` justification alternates, special alignments (such as inverted goblet and centered last line), Hebrew drop caps, structured lists (bullet, decimal, Hebrew, gematria), endnotes, and automatic Hebrew gematria numbering.

### Multi-Stream & Sacred Book Layouts
- **Live *Tzurat HaDaf*:** Synchronized 2-, 3-, and 4-column layouts for Talmud (*Shas*) and *Mikraot Gedolot*, featuring authentic Vilna 4-line opening bridges, mirrored Amud Aleph/Bet Rashi and Tosafot placement, banded expansion after commentaries finish, and automatic L-shaped wrapping around the main text.
- **Multi-Layered Footnotes:** Parallel footnote apparatus streams with support for tables and images inside both body text and footnotes.
- **Sacred Book Design Wizard:** Guided setup for traditional book layouts, dedication, approbation, and memorial pages, polygon frame borders, and a local ornaments library (SVG, PNG, JPEG) including memorial candle vector ornaments, custom asset uploads, and editable vector divider flourishes with PDF parity.
- **Layout Template Detection:** Import an existing PDF or scanned page to automatically detect its structure and match it to a TypesetOK template.

### Writing, AI Assistant & Editing Workspace
- **Welcome Shelf & Studio Shell:** Bound leather-style book covers with real cover previews on the welcome screen, unified window controls, a reorganized 36px status bar with a print-check pill, and full Hebrew/English localization across all dialogs and the built-in user guide.
- **Focused Workspace Modes:** Switch between **Writing** and **Typesetting** views with an optional split-view toggle, persistent structure sidebar, and non-blocking docked drawers alongside the live page canvas.
- **Interactive Canvas & Story Editor:** Edit long chapters smoothly in the ProseMirror-based Story Editor with popovers, searchable `FontPicker` with recents, smart hyperlinks, free font sizing, contrast handling, preserved alignment modes, direct image controls, and custom desktop and pages context menus; double-click a page frame for inline adjustments, or drag interactive canvas handles to resize margins and frames with live mm/pt readouts.
- **Studio & Book Production Tools:** Line quality map, flip-book preview, focus mode, print sheets/signatures calculator, version timeline checkpoints, cover wizard, 3D book mockup preview, layout optimizer, and reviewer proof file export.
- **AI Assistant & External Agents (Opt-In):** Docked AI side panel powered by the shared `AI Action IR v3.0.0` schema (55 ops) with streaming responses, support for local (Ollama, LM Studio) and cloud providers (OpenAI-compatible, Anthropic, Gemini), smart text chunking, sacred-name protection, a secured local Agent API (`MCP`/`ACP`, 23 tools), and a `tok-cli mcp` stdio server (17 tools) with document lifecycle tools (consent-gated), SVG/PNG page previews, layout diagnostics, and installed font listing. See [`docs/AI_ASSISTANT.md`](./docs/AI_ASSISTANT.md).
- **External Translation & Otzaria Integration:** Hebrew/English translation via user-configured external APIs (with Windows DPAPI-encrypted key storage; offline model provider infrastructure is prepared without bundled weights), alongside Otzaria citation detection, deep links (`otzaria://` and `zayit://` protocol status), and batch reference verification. See [`docs/OTZARIA_INTEGRATION.md`](./docs/OTZARIA_INTEGRATION.md).
- **Self-Contained Project Files (`.tok`) & Diagnostics:** Documents, fonts, and embedded assets are saved atomically in a single portable `.tok` package with advisory lock-file protection (`.tok.lock`) and rolling backups, backed by plain-language error messages, unclean-exit recovery prompts, and a Problem Report dialog with copyable diagnostic logs.

### Print-Ready Export & Proofreading
- **Print-Standard PDF Export:** Direct export to `PDF/X-1a:2001` and `PDF/X-4` with ISO 32000-1 Annex F Fast Web View linearization, CMYK color support, spot colors, per-profile embedded or external ICC profiles and LUT tables (`FOGRA39`, `FOGRA51`, `GRACoL2013`, `ISO Coated v2`, `SWOP2006`), ICC rendering intent, CMYK soft-proof preview, 2-up booklet imposition, bleed/trim boxes, crop and registration marks, embedded font subsets (including table fonts/colors), polygon frame borders, and PDF `/Outlines` + `/Link` annotations for TOC and cross-references.
- **Preflight, Prepress Plugins & Automatic Updates:** Built-in pre-press checks (`Preflight`, `DivineNameShield`, `HebrewGrepAcronym`) to catch missing fonts, layout overflows, and Divine Names (*Shemot*) before print, plus automatic background updates from GitHub Releases.

---

## Installation

### Windows (Recommended)
1. Download the latest Windows installer (`TypesetOK-v0.76.1-Setup.exe`) from the [GitHub Releases](https://github.com/TypesetOK/typesetok/releases) page (standard installer only; no portable edition).
2. Run the installer. The interface language defaults to Hebrew if Windows is set to Hebrew, and English for all other languages. You can switch between English and Hebrew anytime in **Settings**.
3. Launch **TypesetOK** from the Start Menu or Desktop shortcut.

**System Requirements:** Windows 10 or Windows 11 (64-bit).

---

## Building from Source

If you want to build TypesetOK yourself or contribute to development:

### Prerequisites
- **OS:** Windows 10/11 (64-bit)
- **Rust:** Stable toolchain (`rustc` / `cargo`) targeting `x86_64-pc-windows-gnu`
- **Node.js:** Version `20.0.0` or higher (`npm`)

> Note: On Windows, you can configure a custom Cargo `target-dir` (for example via `CARGO_TARGET_DIR` or a local `.cargo/config.toml`) if your repository path contains non-ASCII characters.

### Build & Run

```powershell
# Install JavaScript dependencies
npm ci

# Type-check and bundle the UI (required before building tok-desktop)
npm run lint
npm run build

# Build the desktop application and CLI
cargo build --workspace

# Launch TypesetOK
npm start
```

To run the test suite:

```powershell
cargo test --workspace
npm test
```

For developers looking for internal architecture details, module layouts, and engineering guidelines, see [`docs/PROJECT_FILES.md`](./docs/PROJECT_FILES.md) and [`CONTRIBUTING.md`](./CONTRIBUTING.md).

---

## Contributing & Community

Contributions, bug reports, and feature suggestions are welcome. Please review [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) before opening a pull request.

See [`CHANGELOG.md`](./CHANGELOG.md) for release history and recent updates.

---

## License

TypesetOK is distributed under the **TypesetOK Non-Commercial Copyleft License v1.4 (`TOK-NCCL v1.4`)**—a source-available, non-commercial license.

- **Permitted:** Personal, academic, research, educational, and non-profit community use; typesetting and distribution **at cost**; individuals typesetting a self-authored book for sale; and **individual professional typesetters** using the software as a desktop tool and charging clients strictly for their own working time and labor (without charging for or marketing the software itself).
- **Restricted:** Selling, bundling, or marketing the software itself; SaaS/cloud hosting; commercial publishers, print shops, and multi-seat agencies; and distributing standalone forks require prior written permission or a commercial license.

For the full legal text, see [`LICENSE.md`](./LICENSE.md). For third-party library and font notices, see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
