# Third-Party Notices & License Compliance Report (`THIRD_PARTY_NOTICES.md`)

This document provides a license inventory and attribution registry for **TypesetOK (TOK)**, derived directly from `Cargo.lock`, `package-lock.json`, and `assets/fonts/`.

---

## 1. Repository License (`LICENSE.md`)

- **License Name:** TypesetOK Source-Available Non-Commercial Copyleft License, Version 1.4 (`TOK-NCCL v1.4`)
- **Copyright Holder:** Copyright (c) 2026, The TypesetOK Project and its Original Author(s) ("Licensor")
- **License Category:** **Source-Available, Non-Commercial Copyleft** (dual-licensed for commercial use)
- **Full Text:** See [`LICENSE.md`](./LICENSE.md)

### Legal Classification & Compatibility Notes

1. **Source-Available vs. Open Source:**
   - `TOK-NCCL v1.4` restricts Commercial Purpose use without a separate written commercial license, so it is a **Source-Available** license rather than an OSI-approved Open Source license.
2. **Section 3.2 (Output & Permitted Exceptions):**
   - `LICENSE.md` v1.4 defines the Commercial Output Clause together with the explicit exceptions for At-Cost Typesetting (3.2(a)), Self-Authored Books (3.2(b)), and individual Professional Typesetting Labor (3.2(c)). Refer to `LICENSE.md` directly for the governing legal text.
   - Bundled font files in `assets/fonts/` are independently licensed under `SIL OFL-1.1` (see Section 4 below).
3. **Section 14 (Third-Party Dependency Audit from `Cargo.lock` & `package-lock.json`):**
   - **Rust (`Cargo.lock`, 550 third-party crates; 559 total with 9 workspace crates):** Zero GPL/AGPL/LGPL-only crates in the previous `cargo metadata --locked` audit (537 crates); permissive licenses (`MIT`, `Apache-2.0`, `BSD-3-Clause`, `BSD-2-Clause`, `ISC`, `Zlib`, `BSL-1.0`, `Unicode-3.0`, `Unlicense`) plus **7 crates under `MPL-2.0`** (listed in Section 2 below) and dual/triple-licensed `r-efi` (`MIT OR Apache-2.0 OR LGPL-2.1-or-later`, used under `MIT`/`Apache-2.0`). Newly added font-building crates (`write-fonts`, `kurbo`, `read-fonts`, `font-types`) are `MIT OR Apache-2.0`.
   - **npm (`package-lock.json`):** Permissive licenses (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `BlueOak-1.0.0`).
   - **MPL-2.0 Compliance:** MPL-2.0 permits commercial distribution and linking alongside proprietary or non-commercial code provided that MPL-2.0 copyright notices remain intact and any modified MPL-2.0 source files remain available under MPL-2.0. TypesetOK uses these crates unmodified.

---

## 2. Third-Party Rust Dependencies (`Cargo.lock`)

Representative direct and core transitive crates resolved in `Cargo.lock`:

| Crate | Version | License | Role in TypesetOK |
| :--- | :--- | :--- | :--- |
| `serde` | `1.0.229` | `MIT OR Apache-2.0` | Serialization/deserialization for document AST and layout structures |
| `serde_json` | `1.0.157` | `MIT OR Apache-2.0` | JSON parsing and serialization for `.tok` manifests, documents, and IPC |
| `ropey` | `1.6.1` | `MIT` | B-Tree text rope in `tok-core` |
| `rayon` | `1.12.0` | `MIT OR Apache-2.0` | Data-parallel thread pool for typesetting and pagination |
| `thiserror` | `1.0.69` | `MIT OR Apache-2.0` | `std::error::Error` derive macros |
| `log` | `0.4.34` | `MIT OR Apache-2.0` | Structured logging facade |
| `rustybuzz` | `0.18.0` | `MIT` | Pure-Rust OpenType text shaping engine (`mark`, `mkmk`, `kern`, `liga`) |
| `ttf-parser` | `0.24.1` | `MIT OR Apache-2.0` | TrueType/OpenType font table parser |
| `skrifa` | `0.42.1` | `MIT OR Apache-2.0` | Modern OpenType font inspection utilities |
| `write-fonts` | `0.30.0` | `MIT OR Apache-2.0` | OpenType/TrueType table writing for derived nikud fonts (`nikud_build`) |
| `kurbo` | `0.11.3` | `Apache-2.0 OR MIT` | 2D glyph contour geometry transforms during font mark transfer |
| `unicode-bidi` | `0.3.18` | `MIT OR Apache-2.0` | Unicode Bidirectional Algorithm (`UAX #9`) |
| `unicode-normalization` | `0.1.25` | `MIT OR Apache-2.0` | Unicode NFC/NFD normalization |
| `unicode-ccc` | `0.3.0` | `MIT/Apache-2.0` | Canonical Combining Class lookup tables |
| `unicode-properties` | `0.1.4` | `MIT/Apache-2.0` | Unicode character properties |
| `cassowary` | `0.3.0` | `MIT / Apache-2.0` | Linear constraint solver for multi-flow frame geometry |
| `pdf-writer` | `0.12.1` | `MIT OR Apache-2.0` | Low-level binary PDF/X-1a and PDF/X-4 stream generation |
| `quick-xml` | `0.42.0` | `MIT` | Streaming XML parser for OOXML (`.docx`) import |
| `regex` | `1.13.1` | `MIT OR Apache-2.0` | Regular expressions for GREP styles, proofreading, and validation |
| `tauri` | `2.12.7` | `Apache-2.0 OR MIT` | Desktop application runtime and WebView2 shell (`tok-desktop`) |
| `windows` | `0.62.2` | `MIT OR Apache-2.0` | Windows API bindings (DPAPI, Registry, Shell, Print) |
| `reqwest` | `0.13.5` | `MIT OR Apache-2.0` | Async HTTP/HTTPS client in `tok-desktop` |
| `ureq` | `3.5.2` | `MIT OR Apache-2.0` | Synchronous HTTP/HTTPS client in `tok-cli` updater |
| `openssl` | `0.10.82` | `Apache-2.0` | TLS bindings where enabled |
| `ed25519-dalek` | `3.0.0` | `BSD-3-Clause` | Ed25519 signature verification for updates |
| `zip` | `9.1.2` | `MIT` | Archive reader/writer for `.tok`, `.docx`, and `.epub` containers |
| `flate2` | `1.1.10` | `MIT OR Apache-2.0` | Deflate compression support |
| `miniz_oxide` | `0.8.9` | `MIT OR Zlib OR Apache-2.0` | Pure-Rust deflate implementation |
| `sha2` / `digest` | `0.10.9` / `0.10.7` | `MIT OR Apache-2.0` | SHA-256 integrity and determinism hashing |
| `tempfile` | `3.27.0` | `MIT OR Apache-2.0` | Temporary file creation in tests and atomic workflows |
| `smallvec` / `arrayvec` | `1.16.2` / `0.7.8` | `MIT OR Apache-2.0` | Stack-allocated vector primitives |
| `bitflags` | `1.3.2` | `MIT/Apache-2.0` | Type-safe bitmask flags |
| `hashbrown` | `0.12.3` | `MIT OR Apache-2.0` | Hash table implementation |
| `itoa` | `1.0.18` | `MIT OR Apache-2.0` | Fast integer formatting |
| `ryu` | `1.0.23` | `Apache-2.0 OR BSL-1.0` | Fast floating-point formatting |

### Transitive `MPL-2.0` Crates (7 Resolved Entries)

Used unmodified via `tauri` / CSS selector transitive dependencies:

- `cssparser` `0.37.0` and `0.38.0` (`MPL-2.0`)
- `cssparser-macros` `0.7.1` (`MPL-2.0`)
- `dtoa-short` `0.3.5` (`MPL-2.0`)
- `option-ext` `0.2.0` (`MPL-2.0`)
- `selectors` `0.38.0` and `0.41.0` (`MPL-2.0`)

### Transitive `Unicode-3.0` Crates (18 Resolved Entries)

Used unmodified for Unicode tables and internationalization (`icu_*` / `unic-*` crates). Retain Unicode license notices as published in upstream crate sources.

### Note on Previously Flagged Advisories (`audit.toml`)

Check `audit.toml` before each commercial release (`cargo audit`) to review ignored `unmaintained` advisories (including `ttf-parser` and `rustybuzz`).

---

## 3. Third-Party Node.js / TypeScript Dependencies (`package-lock.json`)

| Package Family | License | Role in TypesetOK |
| :--- | :--- | :--- |
| `@tauri-apps/api` | `MIT OR Apache-2.0` | TypeScript IPC client definitions for Tauri v2 |
| `prosemirror-*` | `MIT` | Story editor document model, state, view, history, and commands |
| `onnxruntime-web` | `MIT` | Runs the vocalization model in a worker; its WebAssembly file ships with the app (license: [`LICENSE-onnxruntime.txt`](./assets/nakdimon/LICENSE-onnxruntime.txt)) |
| `typescript` | `Apache-2.0` | TypeScript compiler and typechecker (`tsc`) |
| `esbuild` | `MIT` | Bundle builder for `packages/tok-ui/dist/renderer.js` |
| `jsdom` | `MIT` | DOM environment for frontend unit tests (`31.2.0`) |
| Transitive build utilities | `MIT`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `BlueOak-1.0.0` | Build and test dependencies |

---

## 4. Bundled Fonts (`assets/fonts/`)

All fonts distributed with TypesetOK in `assets/fonts/` and `assets/fonts/ui/` are licensed under the **SIL Open Font License, Version 1.1 (`OFL-1.1`)**:

| Font Family | Files in Repository | Copyright & Author Attribution | License File |
| :--- | :--- | :--- | :--- |
| **David Libre** | `assets/fonts/DavidLibre-Regular.ttf` | Copyright (c) 2015, Meir Sadan (`meir@sadan.com`), Reserved Font Name `"David Libre"`. | [`assets/fonts/OFL-DavidLibre.txt`](./assets/fonts/OFL-DavidLibre.txt) |
| **Frank Ruhl Libre** | `assets/fonts/FrankRuhlLibre-Regular.ttf`, `FrankRuhlLibre-Bold.ttf`, `assets/fonts/ui/frank-ruhl-libre-*.woff2` | Copyright (c) 2015–2016, Yanek Iontef (`yanek@fontef.com`), Reserved Font Name `"Frank Ruhl Libre"`. | [`assets/fonts/ui/OFL-frank-ruhl-libre.txt`](./assets/fonts/ui/OFL-frank-ruhl-libre.txt) |
| **Noto Rashi Hebrew** | `assets/fonts/NotoRashiHebrew-Regular.ttf`, `NotoRashiHebrew-Bold.ttf`, `assets/fonts/ui/noto-rashi-hebrew-*.woff2` | Copyright (c) 2020–2021, Google LLC, Reserved Font Name `"Noto"`. | [`assets/fonts/OFL-Noto.txt`](./assets/fonts/OFL-Noto.txt), [`assets/fonts/ui/OFL-noto-rashi-hebrew.txt`](./assets/fonts/ui/OFL-noto-rashi-hebrew.txt) |
| **Noto Serif Hebrew** | `assets/fonts/NotoSerifHebrew-Regular.ttf` | Copyright (c) 2015–2021, Google LLC, Reserved Font Name `"Noto"`. | [`assets/fonts/OFL-Noto.txt`](./assets/fonts/OFL-Noto.txt) |
| **IBM Plex Sans Hebrew** | `assets/fonts/ui/ibm-plex-sans-hebrew-*.woff2` | Copyright (c) 2017–2021, IBM Corp. (`mike@boldmonday.com`), Reserved Font Name `"IBM Plex"`. | [`assets/fonts/ui/OFL-ibm-plex-sans-hebrew.txt`](./assets/fonts/ui/OFL-ibm-plex-sans-hebrew.txt) |
| **IBM Plex Mono** | `assets/fonts/ui/ibm-plex-mono-*.woff2` | Copyright (c) 2017, IBM Corp. (`mike@boldmonday.com`), Reserved Font Name `"IBM Plex"`. | [`assets/fonts/ui/OFL-ibm-plex-mono.txt`](./assets/fonts/ui/OFL-ibm-plex-mono.txt) |

OFL-1.1 permits bundling and PDF subset embedding in commercial and non-commercial documents, provided copyright/OFL files remain distributed alongside the fonts, fonts are not sold standalone, and Reserved Font Names are not reused for modified fonts.

---

## 5. Bundled Vocalization Model (`assets/nakdimon/`)

| Component | Version | Copyright | License |
| :--- | :--- | :--- | :--- |
| [Nakdimon](https://github.com/elazarg/nakdimon) model (`Nakdimon.onnx`, `Nakdimon.onnx.json`), and its text layer ported in `packages/tok-ui/src/engine/nakdimon/model.ts` | 2.0.0 | Copyright 2022, Elazar Gershuni | `MIT`, [`LICENSE-nakdimon.txt`](./assets/nakdimon/LICENSE-nakdimon.txt) |

---

## 6. Summary of License Terms

- **MIT License:** Permission is granted to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies, retaining the copyright and permission notice, provided "AS IS" without warranty.
- **Apache License 2.0:** Licensed under Apache 2.0 (`http://www.apache.org/licenses/LICENSE-2.0`); distribute with license notice and any modification notices, "AS IS" without warranty.
- **BSD 3-Clause License:** Redistribution permitted with copyright notice, conditions, and disclaimer, without using contributors' names for endorsement.
- **MPL-2.0:** File-level weak copyleft; retain license headers and publish source only for modified MPL-2.0 files.
