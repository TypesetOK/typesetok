<p align="center">
  <img src="assets/icon.png" alt="TypesetOK Icon" width="128" height="128" />
</p>

<h1 align="center">TypesetOK (TOK)</h1>

<p align="center">
  <strong>Desktop Publishing Software for Hebrew, Multi-Stream Sacred Texts, and Print-Ready Books</strong>
</p>

<p align="center">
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

**TypesetOK (TOK)** is a desktop publishing (DTP) application for Windows designed for Hebrew typography, bilingual/bidirectional texts, and complex multi-stream book layouts. Whether you are typesetting a novel, an academic edition, a *Shu"t* (Responsa), *Mikraot Gedolot*, or a Talmudic *Tzurat HaDaf*, TypesetOK gives you precise page control and print-ready PDF output without relying on cloud services.

---

## Features

### Hebrew & Bidirectional Typography
- **Full RTL & Bidi Support:** Accurate handling of right-to-left Hebrew alongside embedded left-to-right text.
- **Niqqud & Biblical Cantillation (*Te'amim*):** Proper mark positioning for vocalized texts, Masoretic marks, and biblical editions.
- **Offline Hebrew Vocalizer (*Nakdan*):** Built-in rule- and lexicon-based nikud engine with interactive disambiguation—works completely offline.
- **Hebrew Justification & Numbering:** Balanced line justification including letter elongation (*Ahaltaram*), special alignments (such as inverted goblet and centered last line), Hebrew drop caps, structured lists (bullet, decimal, Hebrew, gematria), endnotes, and automatic Hebrew gematria numbering.

### Multi-Stream & Sacred Book Layouts
- **Live *Tzurat HaDaf*:** Synchronized 2-, 3-, and 4-column layouts for Talmud (*Shas*) and *Mikraot Gedolot*, including automatic L-shaped commentary wrapping around the main text.
- **Multi-Layered Footnotes:** Parallel footnote apparatus streams with support for tables and images inside both body text and footnotes.
- **Sacred Book Design Wizard:** Guided setup for traditional book layouts, dedication and memorial pages, and a local ornaments library (SVG, PNG, JPEG).
- **Layout Template Detection:** Import an existing PDF or scanned page to automatically detect its structure and match it to a TypesetOK template.

### Writing & Editing Workspace
- **Focused Workspace Modes:** Switch between **Writing** and **Typesetting** views with an optional split-view toggle, persistent structure sidebar, and non-blocking docked drawers alongside the live page canvas.
- **Interactive Canvas & Story Editor:** Edit long chapters smoothly in the ProseMirror-based Story Editor, double-click a page frame for inline adjustments, or drag interactive canvas handles to resize margins and frames with live mm/pt readouts.
- **Self-Contained Project Files (`.tok`):** Documents, fonts, and embedded assets are saved atomically in a single portable `.tok` package.

### Print-Ready Export & Proofreading
- **Print-Standard PDF Export:** Direct export to `PDF/X-1a:2001` and `PDF/X-4` with CMYK color support, spot colors, embedded or external ICC profiles, ICC rendering intent, CMYK soft-proof preview, 2-up booklet imposition, bleed/trim boxes, crop and registration marks, embedded font subsets, and PDF `/Outlines` + `/Link` annotations for TOC and cross-references.
- **Preflight, Prepress Plugins & Automatic Updates:** Built-in pre-press checks (`Preflight`, `DivineNameShield`, `HebrewGrepAcronym`) to catch missing fonts, layout overflows, and Divine Names (*Shemot*) before print, plus automatic background updates from GitHub Releases.

---

## Installation

### Windows (Recommended)
1. Download the latest installer from the [GitHub Releases](https://github.com/TypesetOK/typesetok/releases) page.
2. Run the installer and choose your preferred interface language (English or Hebrew).
3. Launch **TypesetOK** from the Start Menu or Desktop shortcut.

**System Requirements:** Windows 10 or Windows 11 (64-bit).

---

## Building from Source

If you want to build TypesetOK yourself or contribute to development:

### Prerequisites
- **OS:** Windows 10/11 (64-bit)
- **Rust:** Stable toolchain (`rustc` / `cargo`) targeting `x86_64-pc-windows-gnu`
- **Node.js:** Version `20.0.0` or higher (`npm`)

> Note: [`.cargo/config.toml`](./.cargo/config.toml) configures a local `target-dir` (`C:/Users/USER/AppData/Local/tok_target`) to avoid non-ASCII path issues on Windows. Update `target-dir` if your Windows username differs from `USER`.

### Build & Run

```powershell
# Install JavaScript dependencies
npm install

# Build the desktop application and CLI
cargo build --workspace

# Type-check and bundle the UI
npm run lint
npm run build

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
