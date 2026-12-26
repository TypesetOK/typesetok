//! OOXML `word/numbering.xml` parser and hierarchical list counter state machine.

use super::styles::attr_val;
use super::DocxImportError;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::HashMap;
use tok_core::numbering::{GematriaPunctuation, NumberingFormatter, NumberingScheme};

#[derive(Debug, Clone)]
pub struct NumberingLevel {
    pub ilvl: usize,
    pub start: usize,
    pub num_fmt: String,
    pub lvl_text: String,
    pub indent_pt: Option<f32>,
}

impl Default for NumberingLevel {
    fn default() -> Self {
        Self {
            ilvl: 0,
            start: 1,
            num_fmt: "decimal".to_string(),
            lvl_text: "%1.".to_string(),
            indent_pt: None,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct NumInstance {
    pub abstract_num_id: String,
    pub level_overrides: HashMap<usize, usize>,
}

#[derive(Debug, Clone, Default)]
pub struct NumberingRegistry {
    pub abstract_nums: HashMap<String, HashMap<usize, NumberingLevel>>,
    pub num_instances: HashMap<String, NumInstance>,
}

/// Parses `word/numbering.xml` using `quick-xml`.
pub fn parse_numbering_xml(xml: &str) -> Result<NumberingRegistry, DocxImportError> {
    let mut reg = NumberingRegistry::default();
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut buf = Vec::new();
    let mut current_abs_id: Option<String> = None;
    let mut current_abs_levels: HashMap<usize, NumberingLevel> = HashMap::new();
    let mut current_lvl: Option<NumberingLevel> = None;

    let mut current_num_id: Option<String> = None;
    let mut current_num_inst: Option<NumInstance> = None;
    let mut current_override_ilvl: Option<usize> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    "abstractNum" => {
                        current_abs_id = attr_val(&reader, e, "abstractNumId");
                        current_abs_levels.clear();
                    }
                    "lvl" if current_abs_id.is_some() => {
                        let ilvl = attr_val(&reader, e, "ilvl")
                            .and_then(|s| s.parse::<usize>().ok())
                            .unwrap_or(0);
                        current_lvl = Some(NumberingLevel {
                            ilvl,
                            lvl_text: format!("%{}.", ilvl + 1),
                            ..Default::default()
                        });
                    }
                    "start" if current_lvl.is_some() => {
                        if let Some(ref mut lvl) = current_lvl {
                            if let Some(v) =
                                attr_val(&reader, e, "val").and_then(|s| s.parse().ok())
                            {
                                lvl.start = v;
                            }
                        }
                    }
                    "numFmt" if current_lvl.is_some() => {
                        if let Some(ref mut lvl) = current_lvl {
                            if let Some(v) = attr_val(&reader, e, "val") {
                                lvl.num_fmt = v;
                            }
                        }
                    }
                    "lvlText" if current_lvl.is_some() => {
                        if let Some(ref mut lvl) = current_lvl {
                            if let Some(v) = attr_val(&reader, e, "val") {
                                lvl.lvl_text = v;
                            }
                        }
                    }
                    "ind" if current_lvl.is_some() => {
                        if let Some(ref mut lvl) = current_lvl {
                            if let Some(v) = attr_val(&reader, e, "start")
                                .or_else(|| attr_val(&reader, e, "left"))
                                .and_then(|s| s.parse::<f32>().ok())
                            {
                                lvl.indent_pt = Some((v / 20.0 * 10.0).round() / 10.0);
                            }
                        }
                    }
                    "num" => {
                        current_num_id = attr_val(&reader, e, "numId");
                        current_num_inst = Some(NumInstance::default());
                    }
                    "abstractNumId" if current_num_inst.is_some() => {
                        if let Some(ref mut inst) = current_num_inst {
                            if let Some(v) = attr_val(&reader, e, "val") {
                                inst.abstract_num_id = v;
                            }
                        }
                    }
                    "lvlOverride" if current_num_inst.is_some() => {
                        current_override_ilvl =
                            attr_val(&reader, e, "ilvl").and_then(|s| s.parse::<usize>().ok());
                    }
                    "startOverride" if current_num_inst.is_some() => {
                        if let (Some(ref mut inst), Some(ilvl)) =
                            (&mut current_num_inst, current_override_ilvl)
                        {
                            if let Some(v) =
                                attr_val(&reader, e, "val").and_then(|s| s.parse().ok())
                            {
                                inst.level_overrides.insert(ilvl, v);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) => match e.local_name().as_ref() {
                "lvl" => {
                    if let Some(lvl) = current_lvl.take() {
                        current_abs_levels.insert(lvl.ilvl, lvl);
                    }
                }
                "abstractNum" => {
                    if let Some(id) = current_abs_id.take() {
                        reg.abstract_nums
                            .insert(id, std::mem::take(&mut current_abs_levels));
                    }
                }
                "lvlOverride" => {
                    current_override_ilvl = None;
                }
                "num" => {
                    if let (Some(id), Some(inst)) = (current_num_id.take(), current_num_inst.take())
                    {
                        reg.num_instances.insert(id, inst);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(DocxImportError::XmlParse {
                    part: "word/numbering.xml".to_string(),
                    message: e.to_string(),
                });
            }
            _ => {}
        }
        buf.clear();
    }

    Ok(reg)
}

/// Tracks active list counters across paragraphs.
#[derive(Debug, Default)]
pub struct NumberingState {
    counters: HashMap<String, [usize; 10]>,
}

impl NumberingState {
    pub fn next_marker(
        &mut self,
        registry: &NumberingRegistry,
        num_id: &str,
        ilvl: usize,
    ) -> (String, f32) {
        let ilvl = ilvl.min(9);
        let inst = registry.num_instances.get(num_id);
        let abs_id = inst.map(|i| i.abstract_num_id.as_str()).unwrap_or(num_id);
        let abs_levels = registry.abstract_nums.get(abs_id);
        let lvl_def = abs_levels.and_then(|m| m.get(&ilvl));

        let counter_key = if inst.is_some() {
            format!("num:{num_id}")
        } else {
            abs_id.to_string()
        };
        let state = self.counters.entry(counter_key).or_insert([0; 10]);

        for (l, slot) in state.iter_mut().enumerate().take(ilvl) {
            if *slot == 0 {
                let start = inst
                    .and_then(|i| i.level_overrides.get(&l).copied())
                    .or_else(|| abs_levels.and_then(|m| m.get(&l)).map(|d| d.start))
                    .unwrap_or(1);
                *slot = start;
            }
        }

        if state[ilvl] == 0 {
            let start = inst
                .and_then(|i| i.level_overrides.get(&ilvl).copied())
                .or_else(|| lvl_def.map(|d| d.start))
                .unwrap_or(1);
            state[ilvl] = start;
        } else {
            state[ilvl] += 1;
        }

        for slot in state.iter_mut().skip(ilvl + 1) {
            *slot = 0;
        }

        let num_fmt = lvl_def.map(|d| d.num_fmt.as_str()).unwrap_or("decimal");
        let indent_pt = lvl_def
            .and_then(|d| d.indent_pt)
            .unwrap_or(((ilvl + 1) * 18) as f32);

        if num_fmt.eq_ignore_ascii_case("bullet") {
            let glyph = lvl_def
                .map(|d| d.lvl_text.trim())
                .filter(|s| {
                    !s.is_empty()
                        && s.chars()
                            .all(|c| !c.is_control() && !('\u{E000}'..='\u{F8FF}').contains(&c))
                })
                .unwrap_or("•");
            return (glyph.to_string(), indent_pt);
        }

        let pattern = lvl_def
            .map(|d| d.lvl_text.clone())
            .unwrap_or_else(|| format!("%{}.", ilvl + 1));

        let mut rendered = String::new();
        let mut chars = pattern.chars().peekable();
        while let Some(ch) = chars.next() {
            if ch == '%' {
                if let Some(&d) = chars.peek() {
                    if let Some(digit) = d.to_digit(10) {
                        chars.next();
                        let idx = (digit as usize).saturating_sub(1).min(9);
                        let val = state[idx].max(1);
                        let fmt = abs_levels
                            .and_then(|m| m.get(&idx))
                            .map(|d| d.num_fmt.as_str())
                            .unwrap_or(num_fmt);
                        rendered.push_str(&format_counter(val, fmt));
                        continue;
                    }
                }
            }
            rendered.push(ch);
        }

        let trimmed = rendered.trim().to_string();
        if trimmed.is_empty() {
            (
                format!("{}.", format_counter(state[ilvl], num_fmt)),
                indent_pt,
            )
        } else {
            (trimmed, indent_pt)
        }
    }
}

fn format_counter(value: usize, num_fmt: &str) -> String {
    let low = num_fmt.to_ascii_lowercase();
    if low.contains("hebrew") {
        let punct = if low == "hebrew2" {
            GematriaPunctuation::StandardPunctuation
        } else {
            GematriaPunctuation::PlainLetters
        };
        return NumberingFormatter::format(&NumberingScheme::HebrewGematria(punct), value);
    }
    match low.as_str() {
        "bullet" => "•".to_string(),
        "lowerroman" => NumberingFormatter::format(&NumberingScheme::RomanLower, value),
        "upperroman" => NumberingFormatter::format(&NumberingScheme::RomanUpper, value),
        "lowerletter" => {
            let idx = ((value.max(1) - 1) % 26) as u8;
            ((b'a' + idx) as char).to_string()
        }
        "upperletter" => {
            let idx = ((value.max(1) - 1) % 26) as u8;
            ((b'A' + idx) as char).to_string()
        }
        _ => value.to_string(),
    }
}
