# CI fixes (2026-11-30, second run)

Based on the latest GitHub Actions logs:

1. Rustfmt: applied the exact formatting changes reported for `crates/tok-desktop/src/main.rs` and `crates/tok-desktop/src/updater.rs`.
2. Windows test `ornament::tests::compiles_all_four_builtin_ornaments_into_cmyk_vectors`: `folio_circle` previously contained only one SVG shape. Added four small cardinal-point ornaments inside the outer ring so the built-in ornament compiles to multiple vector shapes while preserving its circular frame.

The latest logs show Clippy, determinism, and all 288 frontend tests passing.

Rustfmt and the Windows Rust test could not be rerun in this environment because the Rust toolchain is unavailable. GitHub Actions should be rerun to verify these changes.
