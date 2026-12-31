//! Sacred built-in vector ornaments and zero-dependency SVG-to-PDF compiler.
//!
//! Compiles pure SVG geometry (`<svg>`, `<g>`, `<path>`, `<rect>`, `<circle>`,
//! `<ellipse>`, `<line>`, `<polygon>`, `<polyline>`) into exact PDF path
//! operators with quadratic-to-cubic Bézier elevation, Y-axis flipping, and
//! ICC-managed CMYK or Spot `/Separation` colors.

use crate::cmm::IccColorTransform;
use crate::color::{CmykColor, ColorManagementEngine, IccProfileId};
use pdf_writer::types::ColorSpaceOperand;
use pdf_writer::{Content, Name, Ref};
use std::collections::BTreeMap;
use tok_core::styles::Color;

#[derive(Debug, Clone, Copy)]
pub struct BuiltinOrnamentSpec {
    pub id: &'static str,
    pub label_he: &'static str,
    pub label_en: &'static str,
    pub default_width_pt: f32,
    pub default_height_pt: f32,
    pub svg: &'static str,
}

pub struct BuiltinOrnaments;

impl BuiltinOrnaments {
    pub const ALL: &'static [BuiltinOrnamentSpec] = &[
        BuiltinOrnamentSpec {
            id: "scroll_branch_classic",
            label_he: "ענפי גלילה קלאסיים",
            label_en: "Classic Scrollwork Branches",
            default_width_pt: 180.0,
            default_height_pt: 24.0,
            svg: r#"<svg viewBox="0 0 240 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M120 7.5 L125.5 16 L120 24.5 L114.5 16 Z" fill="currentColor"/><path d="M120 11.5 L122.7 16 L120 20.5 L117.3 16 Z" fill="none" stroke="currentColor" stroke-width="0.9"/><path d="M111.5 16 C100 16 90 9 76 9.5 C64 10 56 17.5 44 17 C33 16.6 25 10.5 16 12 C11.5 12.8 9 16 11 19.2 C12.6 21.8 16.5 21.4 16.8 18.6 C17 16.8 15 16.2 14.3 17.5 C15.2 15.2 19.2 15.6 19.2 18.6 C19.2 22.8 13.8 24.6 10.2 21.6 C6.5 18.6 7 11.8 14.5 9.8 C25 7 34 14.2 44.5 14.5 C55.5 14.8 63 6.8 76.5 7 C91.5 7.2 101 14.2 111.5 14.6 Z" fill="currentColor"/><path d="M107 17.4 C96 17.8 89 23.2 76.5 23.2 C66 23.2 59.5 18.5 52 19.2 C47 19.7 45 23.5 48.2 24.8 C50.6 25.8 52.8 24.2 51.9 22.2 C52.8 21.2 55 23.2 53.5 25.2 C51.2 28.2 45 27.6 43.4 23.2 C42 19.4 45.8 16.2 52 16.2 C60 16.2 66.5 20.8 76.5 20.8 C88 20.8 96 16.2 107 16.2 Z" fill="currentColor"/><path d="M88 11.5 C83 6.5 76 4.8 69 6 C75 7.6 80 10.2 84.5 13 Z" fill="currentColor"/><path d="M62 21.5 C58 25.2 52 26.8 46.5 26 C51 24.2 55.5 22.2 59.5 20.2 Z" fill="currentColor"/><path d="M35 13.8 C30 9.4 23.5 7.8 17.5 8.8 C22.5 10.4 27 12.6 31.5 15 Z" fill="currentColor"/><path d="M128.5 16 C140 16 150 9 164 9.5 C176 10 184 17.5 196 17 C207 16.6 215 10.5 224 12 C228.5 12.8 231 16 229 19.2 C227.4 21.8 223.5 21.4 223.2 18.6 C223 16.8 225 16.2 225.7 17.5 C224.8 15.2 220.8 15.6 220.8 18.6 C220.8 22.8 226.2 24.6 229.8 21.6 C233.5 18.6 233 11.8 225.5 9.8 C215 7 206 14.2 195.5 14.5 C184.5 14.8 177 6.8 163.5 7 C148.5 7.2 139 14.2 128.5 14.6 Z" fill="currentColor"/><path d="M133 17.4 C144 17.8 151 23.2 163.5 23.2 C174 23.2 180.5 18.5 188 19.2 C193 19.7 195 23.5 191.8 24.8 C189.4 25.8 187.2 24.2 188.1 22.2 C187.2 21.2 185 23.2 186.5 25.2 C188.8 28.2 195 27.6 196.6 23.2 C198 19.4 194.2 16.2 188 16.2 C180 16.2 173.5 20.8 163.5 20.8 C152 20.8 144 16.2 133 16.2 Z" fill="currentColor"/><path d="M152 11.5 C157 6.5 164 4.8 171 6 C165 7.6 160 10.2 155.5 13 Z" fill="currentColor"/><path d="M178 21.5 C182 25.2 188 26.8 193.5 26 C189 24.2 184.5 22.2 180.5 20.2 Z" fill="currentColor"/><path d="M205 13.8 C210 9.4 216.5 7.8 222.5 8.8 C217.5 10.4 213 12.6 208.5 15 Z" fill="currentColor"/><circle cx="120" cy="4.2" r="1.4" fill="currentColor"/><circle cx="120" cy="27.8" r="1.4" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "laurel_divider",
            label_he: "ענפי זית ודפנה",
            label_en: "Olive & Laurel Branches",
            default_width_pt: 180.0,
            default_height_pt: 24.0,
            svg: r#"<svg viewBox="0 0 240 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M111 16 C88 16 62 15.2 38 16.8 C27 17.5 18 19.2 11 21.4 C18 18 28 15.8 39 14.8 C62 12.8 88 14.2 111 14.8 Z" fill="currentColor"/><path d="M100 14.4 C96 8.2 88 5.4 81.5 6.8 C86 9.8 92 12.4 98 15 Z" fill="currentColor"/><path d="M92 16.4 C87.5 22.2 80 25 73.5 23.6 C78.5 20.6 84.5 18.2 90.5 16 Z" fill="currentColor"/><path d="M77 13.8 C72.5 7.8 64.5 5 58 6.4 C62.8 9.4 68.8 11.8 75 14.4 Z" fill="currentColor"/><path d="M68 16.6 C63.5 22.4 55.5 25.2 49 23.8 C54 20.8 60 18.4 66.2 16 Z" fill="currentColor"/><path d="M53 14.2 C48.2 8.4 40 6 33.5 7.6 C38.5 10.4 44.5 12.6 51 14.8 Z" fill="currentColor"/><path d="M44 17 C39.5 22.6 31.8 25 25.5 23.4 C30.5 20.6 36.5 18.4 42.2 16.4 Z" fill="currentColor"/><path d="M29 15.6 C24.5 10.6 18 9 12.5 11 C17 12.8 22 14.4 27 16.2 Z" fill="currentColor"/><path d="M129 16 C152 16 178 15.2 202 16.8 C213 17.5 222 19.2 229 21.4 C222 18 212 15.8 201 14.8 C178 12.8 152 14.2 129 14.8 Z" fill="currentColor"/><path d="M140 14.4 C144 8.2 152 5.4 158.5 6.8 C154 9.8 148 12.4 142 15 Z" fill="currentColor"/><path d="M148 16.4 C152.5 22.2 160 25 166.5 23.6 C161.5 20.6 155.5 18.2 149.5 16 Z" fill="currentColor"/><path d="M163 13.8 C167.5 7.8 175.5 5 182 6.4 C177.2 9.4 171.2 11.8 165 14.4 Z" fill="currentColor"/><path d="M172 16.6 C176.5 22.4 184.5 25.2 191 23.8 C186 20.8 180 18.4 173.8 16 Z" fill="currentColor"/><path d="M187 14.2 C191.8 8.4 200 6 206.5 7.6 C201.5 10.4 195.5 12.6 189 14.8 Z" fill="currentColor"/><path d="M196 17 C200.5 22.6 208.2 25 214.5 23.4 C209.5 20.6 203.5 18.4 197.8 16.4 Z" fill="currentColor"/><path d="M211 15.6 C215.5 10.6 222 9 227.5 11 C223 12.8 218 14.4 213 16.2 Z" fill="currentColor"/><circle cx="120" cy="15.5" r="3.4" fill="currentColor"/><circle cx="113.2" cy="15.5" r="1.8" fill="currentColor"/><circle cx="126.8" cy="15.5" r="1.8" fill="currentColor"/><circle cx="120" cy="9.2" r="1.6" fill="currentColor"/><circle cx="120" cy="21.8" r="1.6" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "vine_arabesque",
            label_he: "ערבסקה מעוגלת",
            label_en: "Arabesque Vine Scroll",
            default_width_pt: 192.0,
            default_height_pt: 26.0,
            svg: r#"<svg viewBox="0 0 260 36" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M130 6 C134 11 134 15 130 18 C126 15 126 11 130 6 Z" fill="currentColor"/><path d="M130 30 C134 25 134 21 130 18 C126 21 126 25 130 30 Z" fill="currentColor"/><path d="M119 18 C124 14.2 127.5 14.2 130 18 C127.5 21.8 124 21.8 119 18 Z" fill="currentColor"/><path d="M141 18 C136 14.2 132.5 14.2 130 18 C132.5 21.8 136 21.8 141 18 Z" fill="currentColor"/><path d="M116 18 C102 18 93 8 76 8 C61 8 53 26 36 26 C24 26 15 19.5 11 13.5 C16.5 20.5 25.5 28.4 37.5 28.4 C55.5 28.4 63.5 10.6 76.5 10.6 C91.5 10.6 101 19.6 116 19.2 Z" fill="currentColor"/><path d="M116 18 C102 18 93 28 76 28 C61 28 53 10 36 10 C24 10 15 16.5 11 22.5 C16.5 15.5 25.5 7.6 37.5 7.6 C55.5 7.6 63.5 25.4 76.5 25.4 C91.5 25.4 101 16.4 116 16.8 Z" fill="currentColor"/><path d="M144 18 C158 18 167 8 184 8 C199 8 207 26 224 26 C236 26 245 19.5 249 13.5 C243.5 20.5 234.5 28.4 222.5 28.4 C204.5 28.4 196.5 10.6 183.5 10.6 C168.5 10.6 159 19.6 144 19.2 Z" fill="currentColor"/><path d="M144 18 C158 18 167 28 184 28 C199 28 207 10 224 10 C236 10 245 16.5 249 22.5 C243.5 15.5 234.5 7.6 222.5 7.6 C204.5 7.6 196.5 25.4 183.5 25.4 C168.5 25.4 159 16.4 144 16.8 Z" fill="currentColor"/><circle cx="76" cy="18" r="2.2" fill="currentColor"/><circle cx="184" cy="18" r="2.2" fill="currentColor"/><circle cx="11" cy="18" r="2" fill="currentColor"/><circle cx="249" cy="18" r="2" fill="currentColor"/><circle cx="36" cy="18" r="1.8" fill="currentColor"/><circle cx="224" cy="18" r="1.8" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "acanthus_crest",
            label_he: "עיטור עלים מסולסל",
            label_en: "Acanthus Crest Flourish",
            default_width_pt: 184.0,
            default_height_pt: 28.0,
            svg: r#"<svg viewBox="0 0 260 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M130 5 C135.5 12 138 19 130 24 C122 19 124.5 12 130 5 Z" fill="currentColor"/><path d="M130 35 C134 30 135 26 130 24 C125 26 126 30 130 35 Z" fill="currentColor"/><path d="M123 22 C116 14 104 8 88 9 C76 9.8 68 18.5 55 19.5 C42 20.5 31 12 20 12.5 C12.5 12.8 8 18 11 22.8 C13 26 18 26.2 19.5 23 C20.6 20.6 18.4 18.4 16.5 19.8 C18.5 16.8 23.2 18.5 22.2 22.6 C21 27.6 13.8 29.8 9.2 25.4 C4 20.4 6 10.6 18 9.2 C31 7.6 42 16 55 15.5 C66.5 15 74.5 5.6 88 5.2 C104.5 4.8 118 10.8 126 19 Z" fill="currentColor"/><path d="M118 24 C107 24.5 96 31.2 82 31 C68 30.8 59 23.5 48 25 C42 25.8 39 29.8 42.2 31.4 C44.5 32.5 46.8 31 46 28.8 C47.6 27.8 49.5 30.4 47.6 32.6 C44.6 35.8 38.2 34.4 37.2 29.6 C36.2 24.8 41.2 21.4 48.2 21.4 C60 21.4 68.5 27.8 82 28 C95 28.2 106 22.8 118 22.5 Z" fill="currentColor"/><path d="M137 22 C144 14 156 8 172 9 C184 9.8 192 18.5 205 19.5 C218 20.5 229 12 240 12.5 C247.5 12.8 252 18 249 22.8 C247 26 242 26.2 240.5 23 C239.4 20.6 241.6 18.4 243.5 19.8 C241.5 16.8 236.8 18.5 237.8 22.6 C239 27.6 246.2 29.8 250.8 25.4 C256 20.4 254 10.6 242 9.2 C229 7.6 218 16 205 15.5 C193.5 15 185.5 5.6 172 5.2 C155.5 4.8 142 10.8 134 19 Z" fill="currentColor"/><path d="M142 24 C153 24.5 164 31.2 178 31 C192 30.8 201 23.5 212 25 C218 25.8 221 29.8 217.8 31.4 C215.5 32.5 213.2 31 214 28.8 C212.4 27.8 210.5 30.4 212.4 32.6 C215.4 35.8 221.8 34.4 222.8 29.6 C223.8 24.8 218.8 21.4 211.8 21.4 C200 21.4 191.5 27.8 178 28 C165 28.2 154 22.8 142 22.5 Z" fill="currentColor"/><path d="M106 10.5 C101 5.2 94 3.4 87 4.4 C93 6.2 98 8.8 102.5 11.8 Z" fill="currentColor"/><path d="M154 10.5 C159 5.2 166 3.4 173 4.4 C167 6.2 162 8.8 157.5 11.8 Z" fill="currentColor"/><circle cx="130" cy="2.8" r="1.5" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "filigree_rule",
            label_he: "קו פיליגרן עם קצוות",
            label_en: "Filigree Swirl Rule",
            default_width_pt: 204.0,
            default_height_pt: 19.0,
            svg: r#"<svg viewBox="0 0 260 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M130 4.5 L137.5 12 L130 19.5 L122.5 12 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M130 8 L134 12 L130 16 L126 12 Z" fill="currentColor"/><path d="M117 12 C96 10.2 68 10.6 24 11.4 L24 12.6 C68 13.4 96 13.8 117 12 Z" fill="currentColor"/><path d="M24 11.4 C18 11.4 15 6.8 11 7.6 C7 8.4 6 12.4 8.5 14.8 C10.4 16.6 13.5 16.2 14 14 C14.4 12.4 12.8 11.6 11.9 12.8 C12.8 10.8 15.6 11.6 15.2 14.2 C14.6 17.6 10 18.8 7 15.8 C3.8 12.6 5.2 6.8 10.8 6 C16 5.2 19.2 9.8 25 10.2 Z" fill="currentColor"/><path d="M143 12 C164 10.2 192 10.6 236 11.4 L236 12.6 C192 13.4 164 13.8 143 12 Z" fill="currentColor"/><path d="M236 11.4 C242 11.4 245 6.8 249 7.6 C253 8.4 254 12.4 251.5 14.8 C249.6 16.6 246.5 16.2 246 14 C245.6 12.4 247.2 11.6 248.1 12.8 C247.2 10.8 244.4 11.6 244.8 14.2 C245.4 17.6 250 18.8 253 15.8 C256.2 12.6 254.8 6.8 249.2 6 C244 5.2 240.8 9.8 235 10.2 Z" fill="currentColor"/><path d="M117 12 C110 8 104 6.6 98 8.2 C104 9.2 109.5 10.8 114 13 Z" fill="currentColor"/><path d="M117 12 C110 16 104 17.4 98 15.8 C104 14.8 109.5 13.2 114 11 Z" fill="currentColor"/><path d="M143 12 C150 8 156 6.6 162 8.2 C156 9.2 150.5 10.8 146 13 Z" fill="currentColor"/><path d="M143 12 C150 16 156 17.4 162 15.8 C156 14.8 150.5 13.2 146 11 Z" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "double_scroll_rule",
            label_he: "קו כפול מעוטר",
            label_en: "Double Scroll Rule",
            default_width_pt: 204.0,
            default_height_pt: 19.0,
            svg: r#"<svg viewBox="0 0 260 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><line x1="16" y1="9.2" x2="108" y2="9.2" stroke="currentColor" stroke-width="1.35"/><line x1="16" y1="14.8" x2="108" y2="14.8" stroke="currentColor" stroke-width="0.75"/><line x1="152" y1="9.2" x2="244" y2="9.2" stroke="currentColor" stroke-width="1.35"/><line x1="152" y1="14.8" x2="244" y2="14.8" stroke="currentColor" stroke-width="0.75"/><path d="M108 9.2 Q116 4 122 12 Q116 20 108 14.8" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M152 9.2 Q144 4 138 12 Q144 20 152 14.8" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M130 5 L136.5 12 L130 19 L123.5 12 Z" fill="currentColor"/><circle cx="130" cy="12" r="2.1" fill="none" stroke="currentColor" stroke-width="0.6"/><circle cx="11.5" cy="12" r="2.3" fill="currentColor"/><circle cx="248.5" cy="12" r="2.3" fill="currentColor"/><line x1="4" y1="12" x2="7.5" y2="12" stroke="currentColor" stroke-width="1.2"/><line x1="252.5" y1="12" x2="256" y2="12" stroke="currentColor" stroke-width="1.2"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "tapered_diamond_rule",
            label_he: "קו מדורג ומעוין",
            label_en: "Tapered Diamond Rule",
            default_width_pt: 196.0,
            default_height_pt: 15.0,
            svg: r#"<svg viewBox="0 0 260 20" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M130 3 L137.5 10 L130 17 L122.5 10 Z" fill="currentColor"/><path d="M119.5 10 C102 8.2 58 8.8 10 9.6 L10 10.4 C58 11.2 102 11.8 119.5 10 Z" fill="currentColor"/><path d="M140.5 10 C158 8.2 202 8.8 250 9.6 L250 10.4 C202 11.2 158 11.8 140.5 10 Z" fill="currentColor"/><circle cx="114" cy="10" r="1.6" fill="currentColor"/><circle cx="146" cy="10" r="1.6" fill="currentColor"/><circle cx="7" cy="10" r="1.3" fill="currentColor"/><circle cx="253" cy="10" r="1.3" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "fleuron_triad",
            label_he: "שלישיית עלעלי סיום",
            label_en: "Aldine Fleuron Triad",
            default_width_pt: 132.0,
            default_height_pt: 22.0,
            svg: r#"<svg viewBox="0 0 180 30" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M90 5 C95 8 98 12.5 96.5 16.8 C95 20.8 90 22.8 90 26 C90 22.8 85 20.8 83.5 16.8 C82 12.5 85 8 90 5 Z" fill="currentColor"/><path d="M84 18 C75 18 68 11.5 60 12.5 C54.5 13.2 51 17 51 19.5 C55 18 59 15.6 64 16 C70 16.5 76 20 84 19.5 Z" fill="currentColor"/><path d="M96 18 C105 18 112 11.5 120 12.5 C125.5 13.2 129 17 129 19.5 C125 18 121 15.6 116 16 C110 16.5 104 20 96 19.5 Z" fill="currentColor"/><path d="M51 15.5 C45 10 38 11.5 34 15.5 C38 19.5 45 21 51 15.5 Z" fill="currentColor"/><path d="M129 15.5 C135 10 142 11.5 146 15.5 C142 19.5 135 21 129 15.5 Z" fill="currentColor"/><path d="M31 15.5 L12 15.5" stroke="currentColor" stroke-width="1.1"/><path d="M149 15.5 L168 15.5" stroke="currentColor" stroke-width="1.1"/><circle cx="9" cy="15.5" r="1.6" fill="currentColor"/><circle cx="171" cy="15.5" r="1.6" fill="currentColor"/><circle cx="71" cy="8.5" r="1.4" fill="currentColor"/><circle cx="109" cy="8.5" r="1.4" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "floral_parasha",
            label_he: "עיטור פרשה / פרחים",
            label_en: "Floral Parasha",
            default_width_pt: 164.0,
            default_height_pt: 25.0,
            svg: r#"<svg viewBox="0 0 220 34" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M110 4 C115.5 9.5 115.5 15 110 17 C104.5 15 104.5 9.5 110 4 Z" fill="currentColor"/><path d="M110 30 C115.5 24.5 115.5 19 110 17 C104.5 19 104.5 24.5 110 30 Z" fill="currentColor"/><path d="M97 17 C102.5 11.5 108 11.5 110 17 C108 22.5 102.5 22.5 97 17 Z" fill="currentColor"/><path d="M123 17 C117.5 11.5 112 11.5 110 17 C112 22.5 117.5 22.5 123 17 Z" fill="currentColor"/><path d="M99 8 C105.5 9.5 108.5 13 110 17 C106 15.5 101.5 13 99 8 Z" fill="currentColor"/><path d="M121 8 C114.5 9.5 111.5 13 110 17 C114 15.5 118.5 13 121 8 Z" fill="currentColor"/><path d="M99 26 C105.5 24.5 108.5 21 110 17 C106 18.5 101.5 21 99 26 Z" fill="currentColor"/><path d="M121 26 C114.5 24.5 111.5 21 110 17 C114 18.5 118.5 21 121 26 Z" fill="currentColor"/><path d="M94 17 C80 17 70 9 54 10 C42 10.8 34 18 22 18 C15 18 10 14.5 8 11.5 C12.5 16.5 17.5 20.4 23 20.4 C36 20.4 43 13 54.5 12.6 C69 12 79 19 94 18.4 Z" fill="currentColor"/><path d="M84 18.5 C74 22.5 64 26 52 24.5 C61 22.8 70 20.2 79 17.6 Z" fill="currentColor"/><path d="M126 17 C140 17 150 9 166 10 C178 10.8 186 18 198 18 C205 18 210 14.5 212 11.5 C207.5 16.5 202.5 20.4 197 20.4 C184 20.4 177 13 165.5 12.6 C151 12 141 19 126 18.4 Z" fill="currentColor"/><path d="M136 18.5 C146 22.5 156 26 168 24.5 C159 22.8 150 20.2 141 17.6 Z" fill="currentColor"/><circle cx="110" cy="17" r="2.1" fill="none" stroke="currentColor" stroke-width="0.9"/><circle cx="6" cy="17" r="1.8" fill="currentColor"/><circle cx="214" cy="17" r="1.8" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "menorah_divider",
            label_he: "מנורה ומפריד",
            label_en: "Menorah Divider",
            default_width_pt: 156.0,
            default_height_pt: 28.0,
            svg: r#"<svg viewBox="0 0 220 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><line x1="110" y1="7" x2="110" y2="33" stroke="currentColor" stroke-width="2.1"/><path d="M98 33 Q110 29 122 33 L125 36 L95 36 Z" fill="currentColor"/><path d="M110 26 C99 26 92 18 92 9" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M110 26 C121 26 128 18 128 9" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M110 22 C103 22 98 16.5 98 9" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M110 22 C117 22 122 16.5 122 9" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M110 18 C106 18 104 14 104 9" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M110 18 C114 18 116 14 116 9" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="92" cy="6.6" r="1.3" fill="currentColor"/><circle cx="98" cy="6.6" r="1.3" fill="currentColor"/><circle cx="104" cy="6.6" r="1.3" fill="currentColor"/><circle cx="110" cy="4.6" r="1.5" fill="currentColor"/><circle cx="116" cy="6.6" r="1.3" fill="currentColor"/><circle cx="122" cy="6.6" r="1.3" fill="currentColor"/><circle cx="128" cy="6.6" r="1.3" fill="currentColor"/><path d="M84 20 C68 20 56 12.5 40 13.2 C28 13.8 20 21 10 21 C18 18.8 28 15.8 40 15.6 C55 15.4 68 22.2 84 21.8 Z" fill="currentColor"/><path d="M136 20 C152 20 164 12.5 180 13.2 C192 13.8 200 21 210 21 C202 18.8 192 15.8 180 15.6 C165 15.4 152 22.2 136 21.8 Z" fill="currentColor"/><circle cx="7" cy="20.5" r="1.7" fill="currentColor"/><circle cx="213" cy="20.5" r="1.7" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "crown_torah",
            label_he: "כתר תורה",
            label_en: "Torah Crown",
            default_width_pt: 148.0,
            default_height_pt: 34.0,
            svg: r#"<svg viewBox="0 0 200 46" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M70 33 L64 17 Q77 23 85 24 Q94 12 100 9 Q106 12 115 24 Q123 23 136 17 L130 33 Z" fill="currentColor"/><rect x="70" y="35.5" width="60" height="3.2" rx="1.6" fill="currentColor"/><circle cx="100" cy="6.2" r="2.7" fill="currentColor"/><circle cx="64" cy="14.2" r="2.1" fill="currentColor"/><circle cx="136" cy="14.2" r="2.1" fill="currentColor"/><circle cx="85" cy="20.6" r="1.5" fill="currentColor"/><circle cx="115" cy="20.6" r="1.5" fill="currentColor"/><path d="M62 28 C48 28 38 19.5 24 20.5 C16 21 10 26.5 13 30.5 C15 33 19.2 32 18.8 29 C16.4 30.4 14.5 28 16.5 25.4 C19.4 21.8 27 22.8 36 27.6 C44 31.8 53 31.2 62 29.8 Z" fill="currentColor"/><path d="M138 28 C152 28 162 19.5 176 20.5 C184 21 190 26.5 187 30.5 C185 33 180.8 32 181.2 29 C183.6 30.4 185.5 28 183.5 25.4 C180.6 21.8 173 22.8 164 27.6 C156 31.8 147 31.2 138 29.8 Z" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "star_tailpiece",
            label_he: "חותם מגן דוד",
            label_en: "Star Tailpiece",
            default_width_pt: 116.0,
            default_height_pt: 34.0,
            svg: r#"<svg viewBox="0 0 160 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><polygon points="80,6 96,33 64,33" fill="none" stroke="currentColor" stroke-width="1.8"/><polygon points="80,42 64,15 96,15" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="80" cy="24" r="2.8" fill="currentColor"/><path d="M56 24 C44 24 35 16.5 22 17.5 C14 18 9 23 12 26.8 C14 29.4 17.8 28.4 17.4 25.8 C15.2 27 13.8 24.8 15.6 22.6 C18.2 19.5 25.2 20.4 33 24.2 C40 27.6 48 26.6 56 25.4 Z" fill="currentColor"/><path d="M104 24 C116 24 125 16.5 138 17.5 C146 18 151 23 148 26.8 C146 29.4 142.2 28.4 142.6 25.8 C144.8 27 146.2 24.8 144.4 22.6 C141.8 19.5 134.8 20.4 127 24.2 C120 27.6 112 26.6 104 25.4 Z" fill="currentColor"/><circle cx="8" cy="24" r="1.5" fill="currentColor"/><circle cx="152" cy="24" r="1.5" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "memorial_candle_single",
            label_he: "נר נשמה קלאסי",
            label_en: "Memorial Candle",
            default_width_pt: 48.0,
            default_height_pt: 64.0,
            svg: r#"<svg viewBox="0 0 64 88" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M32 6 C38 16 40 24 32 30 C24 24 26 16 32 6 Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M32 13 C35 18 35.5 22 32 26 C28.5 22 29 18 32 13 Z" fill="currentColor"/><line x1="32" y1="30" x2="32" y2="35" stroke="currentColor" stroke-width="1.6"/><rect x="23" y="35" width="18" height="39" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M23 41 Q27.5 45 32 41 Q36.5 38 41 42" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M16 74 L48 74 L51 80 L13 80 Z" fill="currentColor"/><line x1="10" y1="83" x2="54" y2="83" stroke="currentColor" stroke-width="1.3"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "memorial_candle_stand",
            label_he: "נר נשמה עם פמוט ומעמד",
            label_en: "Memorial Candle Stand",
            default_width_pt: 112.0,
            default_height_pt: 72.0,
            svg: r#"<svg viewBox="0 0 140 88" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M70 5 C76 15 78 23 70 29 C62 23 64 15 70 5 Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M70 12 C73 17 73.5 21 70 25 C66.5 21 67 17 70 12 Z" fill="currentColor"/><line x1="70" y1="29" x2="70" y2="34" stroke="currentColor" stroke-width="1.6"/><rect x="61" y="34" width="18" height="28" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M54 62 Q70 66 86 62 L84 68 Q70 71 56 68 Z" fill="currentColor"/><path d="M62 68 L78 68 L82 78 L58 78 Z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 78 L128 78" stroke="currentColor" stroke-width="1.4"/><path d="M52 50 C38 50 28 40 16 42 C24 44 34 52 52 52 Z" fill="currentColor"/><path d="M88 50 C102 50 112 40 124 42 C116 44 106 52 88 52 Z" fill="currentColor"/><circle cx="12" cy="42" r="1.8" fill="currentColor"/><circle cx="128" cy="42" r="1.8" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_cartouche",
            label_he: "מסגרת כרטוש למספור",
            label_en: "Folio Cartouche",
            default_width_pt: 78.0,
            default_height_pt: 24.0,
            svg: r#"<svg viewBox="0 0 120 36"><path d="M16 18 Q24 5 40 6 L80 6 Q96 5 104 18 Q96 31 80 30 L40 30 Q24 31 16 18 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M22 18 Q28 9 41 9.5 L79 9.5 Q92 9 98 18 Q92 27 79 26.5 L41 26.5 Q28 27 22 18 Z" fill="none" stroke="currentColor" stroke-width="0.6"/><circle cx="10" cy="18" r="2.2" fill="currentColor"/><circle cx="110" cy="18" r="2.2" fill="currentColor"/><line x1="2" y1="18" x2="6" y2="18" stroke="currentColor" stroke-width="1.1"/><line x1="114" y1="18" x2="118" y2="18" stroke="currentColor" stroke-width="1.1"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_scroll",
            label_he: "מגילת קלף למספור",
            label_en: "Folio Scroll",
            default_width_pt: 82.0,
            default_height_pt: 24.0,
            svg: r#"<svg viewBox="0 0 120 36"><path d="M20 9 L100 9 Q110 9 110 18 Q110 27 100 27 L20 27 Q10 27 10 18 Q10 9 20 9 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M16 9 Q10 4 6 10 Q3 15 8 18 Q3 21 6 26 Q10 32 16 27" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M104 9 Q110 4 114 10 Q117 15 112 18 Q117 21 114 26 Q110 32 104 27" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="60" cy="6" r="1.4" fill="currentColor"/><circle cx="60" cy="30" r="1.4" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_circle",
            label_he: "עיגול מעוטר למספור",
            label_en: "Folio Circle",
            default_width_pt: 28.0,
            default_height_pt: 28.0,
            svg: r#"<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="20" cy="20" r="14" fill="none" stroke="currentColor" stroke-width="0.6"/><polygon points="20,1.5 22,4.5 20,7.5 18,4.5" fill="currentColor"/><polygon points="20,32.5 22,35.5 20,38.5 18,35.5" fill="currentColor"/><circle cx="4.5" cy="20" r="1.4" fill="currentColor"/><circle cx="35.5" cy="20" r="1.4" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_ring",
            label_he: "טבעת כפולה למספור",
            label_en: "Folio Double Ring",
            default_width_pt: 28.0,
            default_height_pt: 28.0,
            svg: r#"<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="20" cy="20" r="14.5" fill="none" stroke="currentColor" stroke-width="0.9"/><circle cx="20" cy="3.8" r="1.1" fill="currentColor"/><circle cx="31.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="36.2" cy="20" r="1.1" fill="currentColor"/><circle cx="31.5" cy="31.5" r="1.1" fill="currentColor"/><circle cx="20" cy="36.2" r="1.1" fill="currentColor"/><circle cx="8.5" cy="31.5" r="1.1" fill="currentColor"/><circle cx="3.8" cy="20" r="1.1" fill="currentColor"/><circle cx="8.5" cy="8.5" r="1.1" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_diamond",
            label_he: "מעוין כפול למספור",
            label_en: "Folio Diamond",
            default_width_pt: 30.0,
            default_height_pt: 30.0,
            svg: r#"<svg viewBox="0 0 40 40"><polygon points="20,2 38,20 20,38 2,20" fill="none" stroke="currentColor" stroke-width="1.4"/><polygon points="20,6.5 33.5,20 20,33.5 6.5,20" fill="none" stroke="currentColor" stroke-width="0.75"/><circle cx="20" cy="2" r="1.5" fill="currentColor"/><circle cx="38" cy="20" r="1.5" fill="currentColor"/><circle cx="20" cy="38" r="1.5" fill="currentColor"/><circle cx="2" cy="20" r="1.5" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_octagon",
            label_he: "מתומן מסורתי למספור",
            label_en: "Folio Octagon",
            default_width_pt: 28.0,
            default_height_pt: 28.0,
            svg: r#"<svg viewBox="0 0 40 40"><rect x="7" y="7" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.2"/><polygon points="20,2 38,20 20,38 2,20" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="20" cy="20" r="11.5" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_shield",
            label_he: "מגן קלאסי למספור",
            label_en: "Folio Shield",
            default_width_pt: 34.0,
            default_height_pt: 28.0,
            svg: r#"<svg viewBox="0 0 44 40"><path d="M8 7 Q22 3 36 7 L36 21 Q36 32 22 37 Q8 32 8 21 Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M11.5 10 Q22 6.8 32.5 10 L32.5 20.5 Q32.5 29.5 22 33.5 Q11.5 29.5 11.5 20.5 Z" fill="none" stroke="currentColor" stroke-width="0.65"/><circle cx="22" cy="5.2" r="1.4" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_brackets",
            label_he: "כנפי עיטור למספור",
            label_en: "Folio Winged Brackets",
            default_width_pt: 90.0,
            default_height_pt: 22.0,
            svg: r#"<svg viewBox="0 0 120 32"><path d="M8 16 Q18 9 28 16 Q18 23 8 16 Z M28 16 L40 16 M35 8 Q29 16 35 24" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M112 16 Q102 9 92 16 Q102 23 112 16 Z M92 16 L80 16 M85 8 Q91 16 85 24" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="5" cy="16" r="1.6" fill="currentColor"/><circle cx="115" cy="16" r="1.6" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_crown",
            label_he: "כתר מסגרת למספור",
            label_en: "Folio Crown Frame",
            default_width_pt: 78.0,
            default_height_pt: 26.0,
            svg: r#"<svg viewBox="0 0 120 40"><path d="M46 11 L43 5 L53 8 L60 3 L67 8 L77 5 L74 11 Z" fill="currentColor"/><path d="M24 23 Q30 13 44 13 L76 13 Q90 13 96 23 Q90 33 76 33 L44 33 Q30 33 24 23 Z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="17" cy="23" r="1.8" fill="currentColor"/><circle cx="103" cy="23" r="1.8" fill="currentColor"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_star",
            label_he: "מגן דוד למספור",
            label_en: "Folio Star of David",
            default_width_pt: 30.0,
            default_height_pt: 30.0,
            svg: r#"<svg viewBox="0 0 40 40"><polygon points="20,2.5 35,28.5 5,28.5" fill="none" stroke="currentColor" stroke-width="1.2"/><polygon points="20,37.5 5,11.5 35,11.5" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="20" cy="20" r="8.2" fill="none" stroke="currentColor" stroke-width="0.6"/></svg>"#,
        },
        BuiltinOrnamentSpec {
            id: "folio_laurel",
            label_he: "זר עלי זית למספור",
            label_en: "Folio Olive Wreath",
            default_width_pt: 72.0,
            default_height_pt: 26.0,
            svg: r#"<svg viewBox="0 0 100 36"><path d="M36 28 Q22 24 20 12 M64 28 Q78 24 80 12" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M22 14 Q16 12 18 8 Q23 10 22 14 Z M23 20 Q16 20 17 16 Q22 16 23 20 Z M28 26 Q22 27 22 23 Q27 22 28 26 Z" fill="currentColor"/><path d="M78 14 Q84 12 82 8 Q77 10 78 14 Z M77 20 Q84 20 83 16 Q78 16 77 20 Z M72 26 Q78 27 78 23 Q73 22 72 26 Z" fill="currentColor"/><circle cx="50" cy="30" r="1.6" fill="currentColor"/></svg>"#,
        },
    ];

    pub fn find(id: &str) -> Option<&'static BuiltinOrnamentSpec> {
        Self::ALL.iter().find(|s| s.id == id)
    }

    pub fn get_svg(id: &str) -> Option<&'static str> {
        Self::find(id).map(|s| s.svg)
    }
}

#[derive(Debug, Clone, Copy)]
struct Matrix2D {
    a: f32,
    b: f32,
    c: f32,
    d: f32,
    e: f32,
    f: f32,
}

impl Matrix2D {
    const IDENTITY: Self = Self {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        e: 0.0,
        f: 0.0,
    };

    fn mul(self, rhs: Self) -> Self {
        Self {
            a: self.a * rhs.a + self.c * rhs.b,
            b: self.b * rhs.a + self.d * rhs.b,
            c: self.a * rhs.c + self.c * rhs.d,
            d: self.b * rhs.c + self.d * rhs.d,
            e: self.a * rhs.e + self.c * rhs.f + self.e,
            f: self.b * rhs.e + self.d * rhs.f + self.f,
        }
    }

    #[inline]
    fn apply(self, x: f32, y: f32) -> (f32, f32) {
        (
            self.a * x + self.c * y + self.e,
            self.b * x + self.d * y + self.f,
        )
    }
}

#[derive(Debug, Clone)]
enum PaintSpec {
    None,
    CurrentColor,
    ExplicitRgb(f32, f32, f32),
}

fn parse_attr(attrs: &str, name: &str) -> Option<String> {
    let bytes = attrs.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        while i < bytes.len() && (bytes[i] as char).is_ascii_whitespace() {
            i += 1;
        }
        let key_start = i;
        while i < bytes.len() && bytes[i] != b'=' && !(bytes[i] as char).is_ascii_whitespace() {
            i += 1;
        }
        let key = &attrs[key_start..i];
        while i < bytes.len() && (bytes[i] as char).is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] != b'=' {
            while i < bytes.len() && !(bytes[i] as char).is_ascii_whitespace() {
                i += 1;
            }
            continue;
        }
        i += 1; // skip '='
        while i < bytes.len() && (bytes[i] as char).is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let quote = bytes[i];
        let val = if quote == b'"' || quote == b'\'' {
            i += 1;
            let v_start = i;
            while i < bytes.len() && bytes[i] != quote {
                i += 1;
            }
            let s = &attrs[v_start..i];
            if i < bytes.len() {
                i += 1;
            }
            s
        } else {
            let v_start = i;
            while i < bytes.len() && !(bytes[i] as char).is_ascii_whitespace() {
                i += 1;
            }
            &attrs[v_start..i]
        };
        if key.eq_ignore_ascii_case(name) {
            return Some(val.trim().to_string());
        }
    }
    None
}

fn parse_f32_attr(attrs: &str, name: &str, default_val: f32) -> f32 {
    parse_attr(attrs, name)
        .and_then(|s| {
            s.trim_end_matches("px")
                .trim_end_matches("pt")
                .parse::<f32>()
                .ok()
        })
        .filter(|v| v.is_finite())
        .unwrap_or(default_val)
}

fn parse_paint(val: Option<&str>, default_spec: PaintSpec) -> PaintSpec {
    let Some(raw) = val.map(str::trim) else {
        return default_spec;
    };
    if raw.eq_ignore_ascii_case("none") || raw.eq_ignore_ascii_case("transparent") {
        return PaintSpec::None;
    }
    if raw.eq_ignore_ascii_case("currentcolor") || raw.eq_ignore_ascii_case("inherit") {
        return PaintSpec::CurrentColor;
    }
    if let Some(hex) = raw.strip_prefix('#') {
        if hex.len() == 6 {
            if let (Ok(r), Ok(g), Ok(b)) = (
                u8::from_str_radix(&hex[0..2], 16),
                u8::from_str_radix(&hex[2..4], 16),
                u8::from_str_radix(&hex[4..6], 16),
            ) {
                return PaintSpec::ExplicitRgb(
                    r as f32 / 255.0,
                    g as f32 / 255.0,
                    b as f32 / 255.0,
                );
            }
        } else if hex.len() == 3 {
            let nib = |c: &str| {
                u8::from_str_radix(c, 16)
                    .ok()
                    .map(|v| (v * 17) as f32 / 255.0)
            };
            if let (Some(r), Some(g), Some(b)) = (nib(&hex[0..1]), nib(&hex[1..2]), nib(&hex[2..3]))
            {
                return PaintSpec::ExplicitRgb(r, g, b);
            }
        }
    }
    if raw.eq_ignore_ascii_case("black") {
        return PaintSpec::ExplicitRgb(0.0, 0.0, 0.0);
    }
    PaintSpec::CurrentColor
}

fn parse_transform(attr: Option<&str>) -> Matrix2D {
    let Some(raw) = attr else {
        return Matrix2D::IDENTITY;
    };
    let mut cur = Matrix2D::IDENTITY;
    let mut rest = raw.trim();
    while !rest.is_empty() {
        let Some(open) = rest.find('(') else { break };
        let Some(close) = rest[open + 1..].find(')') else {
            break;
        };
        let op = rest[..open].trim();
        let args_str = &rest[open + 1..open + 1 + close];
        let nums: Vec<f32> = args_str
            .split(|c: char| c == ',' || c.is_ascii_whitespace())
            .filter(|s| !s.is_empty())
            .filter_map(|s| s.parse::<f32>().ok())
            .collect();
        let next = if op.eq_ignore_ascii_case("translate") && !nums.is_empty() {
            Matrix2D {
                a: 1.0,
                b: 0.0,
                c: 0.0,
                d: 1.0,
                e: nums[0],
                f: *nums.get(1).unwrap_or(&0.0),
            }
        } else if op.eq_ignore_ascii_case("scale") && !nums.is_empty() {
            let sx = nums[0];
            let sy = *nums.get(1).unwrap_or(&sx);
            Matrix2D {
                a: sx,
                b: 0.0,
                c: 0.0,
                d: sy,
                e: 0.0,
                f: 0.0,
            }
        } else if op.eq_ignore_ascii_case("matrix") && nums.len() >= 6 {
            Matrix2D {
                a: nums[0],
                b: nums[1],
                c: nums[2],
                d: nums[3],
                e: nums[4],
                f: nums[5],
            }
        } else {
            Matrix2D::IDENTITY
        };
        cur = cur.mul(next);
        rest = rest[open + 1 + close + 1..].trim();
    }
    cur
}

fn parse_number_list(raw: &str) -> Vec<f32> {
    let mut nums = Vec::new();
    let bytes = raw.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b',' || (b as char).is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let start = i;
        if b == b'+' || b == b'-' {
            i += 1;
        }
        let mut seen_dot = false;
        while i < bytes.len() {
            let ch = bytes[i];
            if ch.is_ascii_digit() {
                i += 1;
            } else if ch == b'.' && !seen_dot {
                seen_dot = true;
                i += 1;
            } else if (ch == b'e' || ch == b'E') && i + 1 < bytes.len() {
                i += 1;
                if bytes[i] == b'+' || bytes[i] == b'-' {
                    i += 1;
                }
            } else {
                break;
            }
        }
        if i > start {
            if let Ok(v) = raw[start..i].parse::<f32>() {
                if v.is_finite() {
                    nums.push(v);
                }
            }
        } else {
            i += 1;
        }
    }
    nums
}

#[derive(Debug, Clone)]
enum PathToken {
    Cmd(char),
    Num(f32),
}

fn tokenize_path_d(d: &str) -> Vec<PathToken> {
    let mut out = Vec::new();
    let bytes = d.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if (b as char).is_ascii_whitespace() || b == b',' {
            i += 1;
            continue;
        }
        if (b as char).is_ascii_alphabetic() && b != b'e' && b != b'E' {
            out.push(PathToken::Cmd(b as char));
            i += 1;
            continue;
        }
        let start = i;
        if b == b'+' || b == b'-' {
            i += 1;
        }
        let mut seen_dot = false;
        while i < bytes.len() {
            let ch = bytes[i];
            if ch.is_ascii_digit() {
                i += 1;
            } else if ch == b'.' && !seen_dot {
                seen_dot = true;
                i += 1;
            } else if (ch == b'e' || ch == b'E') && i > start && i + 1 < bytes.len() {
                i += 1;
                if bytes[i] == b'+' || bytes[i] == b'-' {
                    i += 1;
                }
            } else {
                break;
            }
        }
        if i > start {
            if let Ok(n) = d[start..i].parse::<f32>() {
                if n.is_finite() {
                    out.push(PathToken::Num(n));
                }
            }
        } else {
            i += 1;
        }
    }
    out
}

pub struct SvgVectorCompiler;

impl SvgVectorCompiler {
    /// Emits a fill color matching `PaintSpec` (Spot or ICC-managed CMYK; never DeviceRGB).
    fn set_fill_paint(
        content: &mut Content,
        spec: &PaintSpec,
        default_color: &Color,
        profile: IccProfileId,
        spot_colors: &BTreeMap<String, (String, Ref, CmykColor)>,
        color_transform: Option<&IccColorTransform>,
    ) {
        match spec {
            PaintSpec::None => {}
            PaintSpec::CurrentColor => {
                if let Color::Spot { name, tint, .. } = default_color {
                    if let Some((res_name, _, _)) = spot_colors.get(name) {
                        content.set_fill_color_space(ColorSpaceOperand::Named(Name(
                            res_name.as_bytes(),
                        )));
                        content.set_fill_color([tint.clamp(0.0, 1.0)]);
                        return;
                    }
                }
                let cmyk = match color_transform {
                    Some(xf) => xf.convert_color(default_color),
                    None => ColorManagementEngine::convert_color(default_color, profile),
                };
                content.set_fill_cmyk(cmyk.c, cmyk.m, cmyk.y, cmyk.k);
            }
            PaintSpec::ExplicitRgb(r, g, b) => {
                let cmyk = match color_transform {
                    Some(xf) => xf.rgb_to_cmyk(*r, *g, *b),
                    None => ColorManagementEngine::rgb_to_cmyk_managed(*r, *g, *b, profile),
                };
                content.set_fill_cmyk(cmyk.c, cmyk.m, cmyk.y, cmyk.k);
            }
        }
    }

    /// Emits a stroke color matching `PaintSpec` (Spot or ICC-managed CMYK; never DeviceRGB).
    fn set_stroke_paint(
        content: &mut Content,
        spec: &PaintSpec,
        default_color: &Color,
        profile: IccProfileId,
        spot_colors: &BTreeMap<String, (String, Ref, CmykColor)>,
        color_transform: Option<&IccColorTransform>,
    ) {
        match spec {
            PaintSpec::None => {}
            PaintSpec::CurrentColor => {
                if let Color::Spot { name, tint, .. } = default_color {
                    if let Some((res_name, _, _)) = spot_colors.get(name) {
                        content.set_stroke_color_space(ColorSpaceOperand::Named(Name(
                            res_name.as_bytes(),
                        )));
                        content.set_stroke_color([tint.clamp(0.0, 1.0)]);
                        return;
                    }
                }
                let cmyk = match color_transform {
                    Some(xf) => xf.convert_color(default_color),
                    None => ColorManagementEngine::convert_color(default_color, profile),
                };
                content.set_stroke_cmyk(cmyk.c, cmyk.m, cmyk.y, cmyk.k);
            }
            PaintSpec::ExplicitRgb(r, g, b) => {
                let cmyk = match color_transform {
                    Some(xf) => xf.rgb_to_cmyk(*r, *g, *b),
                    None => ColorManagementEngine::rgb_to_cmyk_managed(*r, *g, *b, profile),
                };
                content.set_stroke_cmyk(cmyk.c, cmyk.m, cmyk.y, cmyk.k);
            }
        }
    }

    fn emit_ellipse_path(
        content: &mut Content,
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        map_pt: &dyn Fn(f32, f32) -> (f32, f32),
    ) {
        const KAPPA: f32 = 0.5522848;
        let ox = rx * KAPPA;
        let oy = ry * KAPPA;
        let (p0x, p0y) = map_pt(cx + rx, cy);
        content.move_to(p0x, p0y);

        let (c1x, c1y) = map_pt(cx + rx, cy + oy);
        let (c2x, c2y) = map_pt(cx + ox, cy + ry);
        let (p1x, p1y) = map_pt(cx, cy + ry);
        content.cubic_to(c1x, c1y, c2x, c2y, p1x, p1y);

        let (c3x, c3y) = map_pt(cx - ox, cy + ry);
        let (c4x, c4y) = map_pt(cx - rx, cy + oy);
        let (p2x, p2y) = map_pt(cx - rx, cy);
        content.cubic_to(c3x, c3y, c4x, c4y, p2x, p2y);

        let (c5x, c5y) = map_pt(cx - rx, cy - oy);
        let (c6x, c6y) = map_pt(cx - ox, cy - ry);
        let (p3x, p3y) = map_pt(cx, cy - ry);
        content.cubic_to(c5x, c5y, c6x, c6y, p3x, p3y);

        let (c7x, c7y) = map_pt(cx + ox, cy - ry);
        let (c8x, c8y) = map_pt(cx + rx, cy - oy);
        content.cubic_to(c7x, c7y, c8x, c8y, p0x, p0y);
        content.close_path();
    }

    fn emit_path_d(content: &mut Content, d: &str, map_pt: &dyn Fn(f32, f32) -> (f32, f32)) {
        let tokens = tokenize_path_d(d);
        let mut ti = 0usize;
        let mut cmd = '\0';
        let mut cur_x = 0.0_f32;
        let mut cur_y = 0.0_f32;
        let mut sub_x = 0.0_f32;
        let mut sub_y = 0.0_f32;
        let mut prev_c2: Option<(f32, f32)> = None;
        let mut prev_qcp: Option<(f32, f32)> = None;

        let next_num = |tokens: &[PathToken], idx: &mut usize| -> Option<f32> {
            match tokens.get(*idx) {
                Some(PathToken::Num(n)) => {
                    *idx += 1;
                    Some(*n)
                }
                _ => None,
            }
        };

        while ti < tokens.len() {
            if let PathToken::Cmd(c) = tokens[ti] {
                cmd = c;
                ti += 1;
                if matches!(cmd, 'Z' | 'z') {
                    content.close_path();
                    cur_x = sub_x;
                    cur_y = sub_y;
                    prev_c2 = None;
                    prev_qcp = None;
                    continue;
                }
            }
            if cmd == '\0' {
                ti += 1;
                continue;
            }
            let is_rel = cmd.is_ascii_lowercase();
            match cmd {
                'M' | 'm' => {
                    let (Some(mut x), Some(mut y)) =
                        (next_num(&tokens, &mut ti), next_num(&tokens, &mut ti))
                    else {
                        break;
                    };
                    if is_rel {
                        x += cur_x;
                        y += cur_y;
                    }
                    let (px, py) = map_pt(x, y);
                    content.move_to(px, py);
                    cur_x = x;
                    cur_y = y;
                    sub_x = x;
                    sub_y = y;
                    cmd = if is_rel { 'l' } else { 'L' };
                    prev_c2 = None;
                    prev_qcp = None;
                }
                'L' | 'l' => {
                    let (Some(mut x), Some(mut y)) =
                        (next_num(&tokens, &mut ti), next_num(&tokens, &mut ti))
                    else {
                        break;
                    };
                    if is_rel {
                        x += cur_x;
                        y += cur_y;
                    }
                    let (px, py) = map_pt(x, y);
                    content.line_to(px, py);
                    cur_x = x;
                    cur_y = y;
                    prev_c2 = None;
                    prev_qcp = None;
                }
                'H' | 'h' => {
                    let Some(mut x) = next_num(&tokens, &mut ti) else {
                        break;
                    };
                    if is_rel {
                        x += cur_x;
                    }
                    let (px, py) = map_pt(x, cur_y);
                    content.line_to(px, py);
                    cur_x = x;
                    prev_c2 = None;
                    prev_qcp = None;
                }
                'V' | 'v' => {
                    let Some(mut y) = next_num(&tokens, &mut ti) else {
                        break;
                    };
                    if is_rel {
                        y += cur_y;
                    }
                    let (px, py) = map_pt(cur_x, y);
                    content.line_to(px, py);
                    cur_y = y;
                    prev_c2 = None;
                    prev_qcp = None;
                }
                'C' | 'c' => {
                    let (
                        Some(mut x1),
                        Some(mut y1),
                        Some(mut x2),
                        Some(mut y2),
                        Some(mut x),
                        Some(mut y),
                    ) = (
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                    )
                    else {
                        break;
                    };
                    if is_rel {
                        x1 += cur_x;
                        y1 += cur_y;
                        x2 += cur_x;
                        y2 += cur_y;
                        x += cur_x;
                        y += cur_y;
                    }
                    let (px1, py1) = map_pt(x1, y1);
                    let (px2, py2) = map_pt(x2, y2);
                    let (px, py) = map_pt(x, y);
                    content.cubic_to(px1, py1, px2, py2, px, py);
                    prev_c2 = Some((x2, y2));
                    prev_qcp = None;
                    cur_x = x;
                    cur_y = y;
                }
                'S' | 's' => {
                    let (Some(mut x2), Some(mut y2), Some(mut x), Some(mut y)) = (
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                    ) else {
                        break;
                    };
                    if is_rel {
                        x2 += cur_x;
                        y2 += cur_y;
                        x += cur_x;
                        y += cur_y;
                    }
                    let (x1, y1) = match prev_c2 {
                        Some((cx, cy)) => (2.0 * cur_x - cx, 2.0 * cur_y - cy),
                        None => (cur_x, cur_y),
                    };
                    let (px1, py1) = map_pt(x1, y1);
                    let (px2, py2) = map_pt(x2, y2);
                    let (px, py) = map_pt(x, y);
                    content.cubic_to(px1, py1, px2, py2, px, py);
                    prev_c2 = Some((x2, y2));
                    prev_qcp = None;
                    cur_x = x;
                    cur_y = y;
                }
                'Q' | 'q' => {
                    // Exact quadratic to cubic degree elevation:
                    // C1 = P0 + 2/3 * (Q1 - P0), C2 = P1 + 2/3 * (Q1 - P1)
                    let (Some(mut qx), Some(mut qy), Some(mut x), Some(mut y)) = (
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                    ) else {
                        break;
                    };
                    if is_rel {
                        qx += cur_x;
                        qy += cur_y;
                        x += cur_x;
                        y += cur_y;
                    }
                    let c1x = cur_x + (2.0 / 3.0) * (qx - cur_x);
                    let c1y = cur_y + (2.0 / 3.0) * (qy - cur_y);
                    let c2x = x + (2.0 / 3.0) * (qx - x);
                    let c2y = y + (2.0 / 3.0) * (qy - y);
                    let (px1, py1) = map_pt(c1x, c1y);
                    let (px2, py2) = map_pt(c2x, c2y);
                    let (px, py) = map_pt(x, y);
                    content.cubic_to(px1, py1, px2, py2, px, py);
                    prev_qcp = Some((qx, qy));
                    prev_c2 = None;
                    cur_x = x;
                    cur_y = y;
                }
                'T' | 't' => {
                    let (Some(mut x), Some(mut y)) =
                        (next_num(&tokens, &mut ti), next_num(&tokens, &mut ti))
                    else {
                        break;
                    };
                    if is_rel {
                        x += cur_x;
                        y += cur_y;
                    }
                    let (qx, qy) = match prev_qcp {
                        Some((px, py)) => (2.0 * cur_x - px, 2.0 * cur_y - py),
                        None => (cur_x, cur_y),
                    };
                    let c1x = cur_x + (2.0 / 3.0) * (qx - cur_x);
                    let c1y = cur_y + (2.0 / 3.0) * (qy - cur_y);
                    let c2x = x + (2.0 / 3.0) * (qx - x);
                    let c2y = y + (2.0 / 3.0) * (qy - y);
                    let (px1, py1) = map_pt(c1x, c1y);
                    let (px2, py2) = map_pt(c2x, c2y);
                    let (px, py) = map_pt(x, y);
                    content.cubic_to(px1, py1, px2, py2, px, py);
                    prev_qcp = Some((qx, qy));
                    prev_c2 = None;
                    cur_x = x;
                    cur_y = y;
                }
                'A' | 'a' => {
                    // Consume 7 elliptical arc parameters cleanly and approximate segment end with line_to
                    let vals = [
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                        next_num(&tokens, &mut ti),
                    ];
                    if let (Some(mut x), Some(mut y)) = (vals[5], vals[6]) {
                        if is_rel {
                            x += cur_x;
                            y += cur_y;
                        }
                        let (px, py) = map_pt(x, y);
                        content.line_to(px, py);
                        cur_x = x;
                        cur_y = y;
                        prev_c2 = None;
                        prev_qcp = None;
                    } else {
                        break;
                    }
                }
                _ => {
                    ti += 1;
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn prepare_paint(
        content: &mut Content,
        fill: &PaintSpec,
        stroke: &PaintSpec,
        stroke_width: f32,
        scale: f32,
        default_color: &Color,
        profile: IccProfileId,
        spot_colors: &BTreeMap<String, (String, Ref, CmykColor)>,
        color_transform: Option<&IccColorTransform>,
    ) -> (bool, bool) {
        let do_fill = !matches!(fill, PaintSpec::None);
        let do_stroke = !matches!(stroke, PaintSpec::None);
        if do_fill {
            Self::set_fill_paint(
                content,
                fill,
                default_color,
                profile,
                spot_colors,
                color_transform,
            );
        }
        if do_stroke {
            Self::set_stroke_paint(
                content,
                stroke,
                default_color,
                profile,
                spot_colors,
                color_transform,
            );
            content.set_line_width((stroke_width * scale).max(0.25));
        }
        (do_fill, do_stroke)
    }

    fn finish_paint(content: &mut Content, do_fill: bool, do_stroke: bool, fill_even_odd: bool) {
        match (do_fill, do_stroke, fill_even_odd) {
            (true, true, true) => {
                content.fill_even_odd_and_stroke();
            }
            (true, true, false) => {
                content.fill_nonzero_and_stroke();
            }
            (true, false, true) => {
                content.fill_even_odd();
            }
            (true, false, false) => {
                content.fill_nonzero();
            }
            (false, true, _) => {
                content.stroke();
            }
            (false, false, _) => {}
        }
    }

    /// Compiles an SVG document into PDF vector graphics operators inside `(pdf_x, pdf_y, width_pt, height_pt)`
    /// (where `pdf_y` is bottom-left in PDF points). Returns number of drawn vector shapes.
    #[allow(clippy::too_many_arguments)]
    pub fn compile_into_content(
        svg: &str,
        pdf_x: f32,
        pdf_y: f32,
        width_pt: f32,
        height_pt: f32,
        default_color: &Color,
        profile: IccProfileId,
        spot_colors: &BTreeMap<String, (String, Ref, CmykColor)>,
        content: &mut Content,
    ) -> Result<usize, String> {
        Self::compile_into_content_with_transform(
            svg,
            pdf_x,
            pdf_y,
            width_pt,
            height_pt,
            default_color,
            profile,
            spot_colors,
            None,
            content,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn compile_into_content_with_transform(
        svg: &str,
        pdf_x: f32,
        pdf_y: f32,
        width_pt: f32,
        height_pt: f32,
        default_color: &Color,
        profile: IccProfileId,
        spot_colors: &BTreeMap<String, (String, Ref, CmykColor)>,
        color_transform: Option<&IccColorTransform>,
        content: &mut Content,
    ) -> Result<usize, String> {
        let mut vb_x = 0.0_f32;
        let mut vb_y = 0.0_f32;
        let mut vb_w = 100.0_f32;
        let mut vb_h = 100.0_f32;

        if let Some(svg_start) = svg.find("<svg") {
            if let Some(tag_end) = svg[svg_start..].find('>') {
                let attrs = &svg[svg_start + 4..svg_start + tag_end];
                if let Some(vb) = parse_attr(attrs, "viewBox") {
                    let nums = parse_number_list(&vb);
                    if nums.len() == 4 && nums[2] > 0.0 && nums[3] > 0.0 {
                        vb_x = nums[0];
                        vb_y = nums[1];
                        vb_w = nums[2];
                        vb_h = nums[3];
                    }
                } else {
                    let w = parse_f32_attr(attrs, "width", 100.0);
                    let h = parse_f32_attr(attrs, "height", 100.0);
                    if w > 0.0 && h > 0.0 {
                        vb_w = w;
                        vb_h = h;
                    }
                }
            }
        }

        let scale = (width_pt / vb_w).min(height_pt / vb_h).max(1e-4);
        let pad_x = (width_pt - vb_w * scale) * 0.5;
        let pad_y = (height_pt - vb_h * scale) * 0.5;

        let mut stack: Vec<Matrix2D> = vec![Matrix2D::IDENTITY];
        let mut drawn_shapes = 0usize;

        content.save_state();

        let mut pos = 0usize;
        while let Some(rel_lt) = svg[pos..].find('<') {
            let tag_start = pos + rel_lt + 1;
            let Some(rel_gt) = svg[tag_start..].find('>') else {
                break;
            };
            let raw_tag = svg[tag_start..tag_start + rel_gt].trim();
            pos = tag_start + rel_gt + 1;

            if raw_tag.starts_with('?') || raw_tag.starts_with('!') {
                continue;
            }
            if let Some(rest_tag) = raw_tag.strip_prefix('/') {
                let name = rest_tag.trim();
                if name.eq_ignore_ascii_case("g") && stack.len() > 1 {
                    stack.pop();
                }
                continue;
            }
            let self_closing = raw_tag.ends_with('/');
            let inner = if self_closing {
                raw_tag[..raw_tag.len() - 1].trim()
            } else {
                raw_tag
            };
            let split_idx = inner
                .find(|c: char| c.is_ascii_whitespace())
                .unwrap_or(inner.len());
            let tag_name = inner[..split_idx].trim();
            let attrs = inner[split_idx..].trim();

            if tag_name.eq_ignore_ascii_case("g") {
                let top = *stack.last().unwrap_or(&Matrix2D::IDENTITY);
                let xf = parse_transform(parse_attr(attrs, "transform").as_deref());
                if !self_closing {
                    stack.push(top.mul(xf));
                }
                continue;
            }

            let cur_xf = stack
                .last()
                .unwrap_or(&Matrix2D::IDENTITY)
                .mul(parse_transform(parse_attr(attrs, "transform").as_deref()));

            let map_pt = |sx: f32, sy: f32| -> (f32, f32) {
                let (ux, uy) = cur_xf.apply(sx, sy);
                let x = pdf_x + pad_x + (ux - vb_x) * scale;
                let y = pdf_y + height_pt - pad_y - (uy - vb_y) * scale;
                (x, y)
            };

            let fill_attr = parse_attr(attrs, "fill");
            let stroke_attr = parse_attr(attrs, "stroke");
            let fill = parse_paint(fill_attr.as_deref(), PaintSpec::CurrentColor);
            let stroke = parse_paint(stroke_attr.as_deref(), PaintSpec::None);
            let fill_even_odd =
                parse_attr(attrs, "fill-rule").is_some_and(|r| r.eq_ignore_ascii_case("evenodd"));
            let stroke_width = parse_f32_attr(attrs, "stroke-width", 1.0);

            if tag_name.eq_ignore_ascii_case("path") {
                if let Some(d) = parse_attr(attrs, "d") {
                    let (do_fill, do_stroke) = Self::prepare_paint(
                        content,
                        &fill,
                        &stroke,
                        stroke_width,
                        scale,
                        default_color,
                        profile,
                        spot_colors,
                        color_transform,
                    );
                    if do_fill || do_stroke {
                        Self::emit_path_d(content, &d, &map_pt);
                        Self::finish_paint(content, do_fill, do_stroke, fill_even_odd);
                        drawn_shapes += 1;
                    }
                }
            } else if tag_name.eq_ignore_ascii_case("rect") {
                let x = parse_f32_attr(attrs, "x", 0.0);
                let y = parse_f32_attr(attrs, "y", 0.0);
                let w = parse_f32_attr(attrs, "width", 0.0);
                let h = parse_f32_attr(attrs, "height", 0.0);
                if w > 0.0 && h > 0.0 {
                    let (do_fill, do_stroke) = Self::prepare_paint(
                        content,
                        &fill,
                        &stroke,
                        stroke_width,
                        scale,
                        default_color,
                        profile,
                        spot_colors,
                        color_transform,
                    );
                    if do_fill || do_stroke {
                        let (p0x, p0y) = map_pt(x, y);
                        let (p1x, p1y) = map_pt(x + w, y);
                        let (p2x, p2y) = map_pt(x + w, y + h);
                        let (p3x, p3y) = map_pt(x, y + h);
                        content
                            .move_to(p0x, p0y)
                            .line_to(p1x, p1y)
                            .line_to(p2x, p2y)
                            .line_to(p3x, p3y)
                            .close_path();
                        Self::finish_paint(content, do_fill, do_stroke, fill_even_odd);
                        drawn_shapes += 1;
                    }
                }
            } else if tag_name.eq_ignore_ascii_case("circle") {
                let cx = parse_f32_attr(attrs, "cx", 0.0);
                let cy = parse_f32_attr(attrs, "cy", 0.0);
                let r = parse_f32_attr(attrs, "r", 0.0);
                if r > 0.0 {
                    let (do_fill, do_stroke) = Self::prepare_paint(
                        content,
                        &fill,
                        &stroke,
                        stroke_width,
                        scale,
                        default_color,
                        profile,
                        spot_colors,
                        color_transform,
                    );
                    if do_fill || do_stroke {
                        Self::emit_ellipse_path(content, cx, cy, r, r, &map_pt);
                        Self::finish_paint(content, do_fill, do_stroke, fill_even_odd);
                        drawn_shapes += 1;
                    }
                }
            } else if tag_name.eq_ignore_ascii_case("ellipse") {
                let cx = parse_f32_attr(attrs, "cx", 0.0);
                let cy = parse_f32_attr(attrs, "cy", 0.0);
                let rx = parse_f32_attr(attrs, "rx", 0.0);
                let ry = parse_f32_attr(attrs, "ry", 0.0);
                if rx > 0.0 && ry > 0.0 {
                    let (do_fill, do_stroke) = Self::prepare_paint(
                        content,
                        &fill,
                        &stroke,
                        stroke_width,
                        scale,
                        default_color,
                        profile,
                        spot_colors,
                        color_transform,
                    );
                    if do_fill || do_stroke {
                        Self::emit_ellipse_path(content, cx, cy, rx, ry, &map_pt);
                        Self::finish_paint(content, do_fill, do_stroke, fill_even_odd);
                        drawn_shapes += 1;
                    }
                }
            } else if tag_name.eq_ignore_ascii_case("line") {
                let x1 = parse_f32_attr(attrs, "x1", 0.0);
                let y1 = parse_f32_attr(attrs, "y1", 0.0);
                let x2 = parse_f32_attr(attrs, "x2", 0.0);
                let y2 = parse_f32_attr(attrs, "y2", 0.0);
                let eff_stroke = parse_paint(stroke_attr.as_deref(), PaintSpec::CurrentColor);
                let (do_fill, do_stroke) = Self::prepare_paint(
                    content,
                    &PaintSpec::None,
                    &eff_stroke,
                    stroke_width,
                    scale,
                    default_color,
                    profile,
                    spot_colors,
                    color_transform,
                );
                if do_fill || do_stroke {
                    let (p1x, p1y) = map_pt(x1, y1);
                    let (p2x, p2y) = map_pt(x2, y2);
                    content.move_to(p1x, p1y).line_to(p2x, p2y);
                    Self::finish_paint(content, do_fill, do_stroke, false);
                    drawn_shapes += 1;
                }
            } else if tag_name.eq_ignore_ascii_case("polygon")
                || tag_name.eq_ignore_ascii_case("polyline")
            {
                let close = tag_name.eq_ignore_ascii_case("polygon");
                if let Some(pts_str) = parse_attr(attrs, "points") {
                    let nums = parse_number_list(&pts_str);
                    if nums.len() >= 4 {
                        let eff_fill = if close {
                            fill
                        } else {
                            parse_paint(fill_attr.as_deref(), PaintSpec::None)
                        };
                        let eff_stroke = if !close && stroke_attr.is_none() {
                            PaintSpec::CurrentColor
                        } else {
                            stroke
                        };
                        let (do_fill, do_stroke) = Self::prepare_paint(
                            content,
                            &eff_fill,
                            &eff_stroke,
                            stroke_width,
                            scale,
                            default_color,
                            profile,
                            spot_colors,
                            color_transform,
                        );
                        if do_fill || do_stroke {
                            let (x0, y0) = map_pt(nums[0], nums[1]);
                            content.move_to(x0, y0);
                            for pair in nums[2..].as_chunks::<2>().0 {
                                let (px, py) = map_pt(pair[0], pair[1]);
                                content.line_to(px, py);
                            }
                            if close {
                                content.close_path();
                            }
                            Self::finish_paint(content, do_fill, do_stroke, fill_even_odd);
                            drawn_shapes += 1;
                        }
                    }
                }
            }
        }

        content.restore_state();
        Ok(drawn_shapes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compiles_all_four_builtin_ornaments_into_cmyk_vectors() {
        let spots = BTreeMap::new();
        for spec in BuiltinOrnaments::ALL {
            let mut content = Content::new();
            let count = SvgVectorCompiler::compile_into_content(
                spec.svg,
                100.0,
                500.0,
                spec.default_width_pt,
                spec.default_height_pt,
                &Color::default(),
                IccProfileId::Fogra39,
                &spots,
                &mut content,
            )
            .unwrap();
            assert!(
                count >= 2,
                "Ornament {} should emit multiple shapes",
                spec.id
            );
            let finished = content.finish();
            let s = String::from_utf8_lossy(&finished);
            assert!(s.contains(" k\n") || s.contains(" K\n"));
            assert!(!s.contains(" rg\n") && !s.contains(" RG\n"));
        }
    }

    #[test]
    fn converts_quadratic_bezier_q_to_cubic_c_with_y_flip() {
        let svg = r##"<svg viewBox="0 0 100 100"><g transform="translate(10,0)"><path d="M 0 0 Q 50 100 80 0" fill="#D4AF37"/></g></svg>"##;
        let spots = BTreeMap::new();
        let mut content = Content::new();
        let count = SvgVectorCompiler::compile_into_content(
            svg,
            0.0,
            200.0,
            100.0,
            100.0,
            &Color::default(),
            IccProfileId::Fogra39,
            &spots,
            &mut content,
        )
        .unwrap();
        assert_eq!(count, 1);
        let finished = content.finish();
        let s = String::from_utf8_lossy(&finished);
        assert!(
            s.contains("10 300 m\n"),
            "Start M(0,0) with translate(10,0) maps to (10,300)"
        );
        assert!(
            s.contains("90 300 c\n"),
            "Quadratic Q must elevate to cubic Bézier 'c' ending at (90,300)"
        );
    }
}
