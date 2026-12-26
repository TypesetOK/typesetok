//! Word-level accuracy of the nakdan against a gold set kept apart from the lexicon.
//! Run with `cargo test -p tok-core --test nikud_accuracy -- --nocapture`.

use std::collections::BTreeMap;
use tok_core::hebrew::{canonicalize_hebrew, strip_nikud, vocalize_text, NikudOptions};

const GOLD: &str = include_str!("data/nikud_gold.tsv");

/// Meteg and qamats qatan are typographic refinements, not reading errors.
fn comparable(word: &str) -> String {
    canonicalize_hebrew(word)
        .replace('\u{05BD}', "")
        .replace('\u{05C7}', "\u{05B8}")
}

#[test]
fn accuracy_does_not_regress() {
    let mut totals: BTreeMap<&str, (usize, usize)> = BTreeMap::new();
    for line in GOLD
        .lines()
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
    {
        let (category, gold) = line.split_once('\t').expect("category<TAB>sentence");
        let out = vocalize_text(&strip_nikud(gold), &NikudOptions::default()).text;
        let expected: Vec<&str> = gold.split_whitespace().collect();
        let actual: Vec<&str> = out.split_whitespace().collect();
        assert_eq!(expected.len(), actual.len(), "{gold}");
        for (want, got) in expected.iter().zip(&actual) {
            let entry = totals.entry(category).or_default();
            entry.1 += 1;
            if comparable(want) == comparable(got) {
                entry.0 += 1;
            } else {
                println!("[{category}] expected {want} got {got}");
            }
        }
    }
    let (mut correct, mut all) = (0, 0);
    for (category, (ok, n)) in &totals {
        println!("{category}: {ok}/{n}");
        correct += ok;
        all += n;
    }
    println!("total: {correct}/{all}");
    // Raise this floor as the engine improves.
    assert!(correct >= BASELINE, "accuracy fell: {correct}/{all}");
}

const BASELINE: usize = 119;
