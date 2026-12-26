use crate::error::StorageError;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const CURRENT_SCHEMA_VERSION: &str = "2.0.0";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SchemaMetadata {
    pub schema_version: String,
    pub min_compatible_version: String,
    #[serde(default)]
    pub unrecognized_extensions: HashMap<String, serde_json::Value>,
}

impl Default for SchemaMetadata {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION.to_string(),
            min_compatible_version: "1.0.0".to_string(),
            unrecognized_extensions: HashMap::new(),
        }
    }
}

pub struct MigrationPipeline;

impl MigrationPipeline {
    pub fn validate_version(version: &str) -> Result<(), StorageError> {
        let (major, _, _) = Self::parse_semver(version)?;
        let (cur_major, _, _) = Self::parse_semver(CURRENT_SCHEMA_VERSION)?;

        if major > cur_major {
            return Err(StorageError::SchemaVersionMismatch {
                expected: CURRENT_SCHEMA_VERSION.to_string(),
                found: version.to_string(),
            });
        }
        Ok(())
    }

    /// Validates the schema version a serialized `DocumentRoot` declares and
    /// returns the JSON ready for deserialization.
    ///
    /// The version lives in `metadata.schema_version` (a top-level
    /// `schema_version` is accepted for older files) and may be written as
    /// `major.minor` ("1.0"). Upgrade steps for older field layouts follow.
    pub fn migrate_document_json(
        mut json_val: serde_json::Value,
    ) -> Result<serde_json::Value, StorageError> {
        let declared = json_val
            .pointer("/metadata/schema_version")
            .or_else(|| json_val.get("schema_version"))
            .and_then(|v| v.as_str())
            .unwrap_or(CURRENT_SCHEMA_VERSION);

        Self::validate_version(&Self::normalize_version(declared))?;
        Self::bold_to_font_weight(&mut json_val);
        Self::upgrade_1_0_to_1_1(&mut json_val);
        Self::upgrade_1_1_to_2_0(&mut json_val);
        Ok(json_val)
    }

    /// Upgrades Schema 1.1.0 documents to 2.0.0 with real structural normalization
    /// while preserving full compatibility with 1.0.0 and 1.1.0 files.
    fn upgrade_1_1_to_2_0(json_val: &mut serde_json::Value) {
        let Some(root) = json_val.as_object_mut() else {
            return;
        };
        let declared_ver = root
            .get("metadata")
            .and_then(|m| m.get("schema_version"))
            .and_then(|v| v.as_str())
            .unwrap_or("1.1.0")
            .to_string();
        let needs_upgrade = Self::normalize_version(&declared_ver).starts_with("1.");
        if !needs_upgrade {
            return;
        }

        // Ensure top-level v2 collections exist as arrays
        for key in [
            "character_styles",
            "grep_rules",
            "master_pages",
            "footnote_apparatuses",
        ] {
            if !root.contains_key(key) {
                root.insert(key.to_string(), serde_json::json!([]));
            }
        }
        // Normalize empty string based_on -> null on paragraph styles
        if let Some(styles) = root
            .get_mut("paragraph_styles")
            .and_then(|s| s.as_array_mut())
        {
            for sty in styles.iter_mut().filter_map(|s| s.as_object_mut()) {
                if sty
                    .get("based_on")
                    .and_then(|v| v.as_str())
                    .is_some_and(|s| s.trim().is_empty())
                {
                    sty.insert("based_on".to_string(), serde_json::Value::Null);
                }
            }
        }
        if needs_upgrade {
            if let Some(meta) = root.get_mut("metadata").and_then(|m| m.as_object_mut()) {
                meta.insert(
                    "schema_version".to_string(),
                    serde_json::json!(CURRENT_SCHEMA_VERSION),
                );
            }
        }
    }

    /// Upgrades Schema 1.0.0 documents to 1.1.0: normalizes legacy alignment names,
    /// ensures paragraph arrays (`spans`, `style_patches`, `inline_notes`) and
    /// section `anchors` maps exist structurally.
    fn upgrade_1_0_to_1_1(json_val: &mut serde_json::Value) {
        let Some(root) = json_val.as_object_mut() else {
            return;
        };
        let is_1_0 = root
            .get("metadata")
            .and_then(|m| m.get("schema_version"))
            .and_then(|v| v.as_str())
            .is_some_and(|v| Self::normalize_version(v).starts_with("1.0."));
        if !is_1_0 {
            return;
        }
        if let Some(sections) = root.get_mut("sections").and_then(|s| s.as_array_mut()) {
            for sec in sections.iter_mut().filter_map(|s| s.as_object_mut()) {
                if !sec.contains_key("anchors") {
                    sec.insert(
                        "anchors".to_string(),
                        serde_json::json!({
                            "anchors": {},
                            "anchor_to_commentaries": {},
                            "primary_node_to_anchors": {},
                            "commentary_to_anchor": {}
                        }),
                    );
                }
                if let Some(flows) = sec.get_mut("flows").and_then(|f| f.as_array_mut()) {
                    for flow in flows.iter_mut().filter_map(|f| f.as_object_mut()) {
                        if let Some(paras) =
                            flow.get_mut("paragraphs").and_then(|p| p.as_array_mut())
                        {
                            for p in paras.iter_mut().filter_map(|p| p.as_object_mut()) {
                                for arr_key in ["spans", "style_patches", "inline_notes"] {
                                    if !p.contains_key(arr_key) {
                                        p.insert(arr_key.to_string(), serde_json::json!([]));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        if let Some(styles) = root
            .get_mut("paragraph_styles")
            .and_then(|s| s.as_array_mut())
        {
            for sty in styles.iter_mut().filter_map(|s| s.as_object_mut()) {
                if let Some(align) = sty.get("alignment").and_then(|v| v.as_str()) {
                    let mapped = match align {
                        "justify" | "justified" => Some("Justified"),
                        "left" => Some("Left"),
                        "right" => Some("Right"),
                        "center" => Some("Center"),
                        _ => None,
                    };
                    if let Some(new_val) = mapped {
                        sty.insert("alignment".to_string(), serde_json::json!(new_val));
                    }
                }
            }
        }
        if let Some(meta) = root.get_mut("metadata").and_then(|m| m.as_object_mut()) {
            let ver = meta
                .get("schema_version")
                .and_then(|v| v.as_str())
                .unwrap_or("1.0.0");
            if Self::normalize_version(ver).starts_with("1.0.") {
                meta.insert("schema_version".to_string(), serde_json::json!("1.1.0"));
            }
        }
    }

    /// Paragraph styles briefly stored `"bold": bool`; they now store
    /// `"font_weight": 400 | 700`. An explicit `font_weight` wins.
    fn bold_to_font_weight(json_val: &mut serde_json::Value) {
        let Some(styles) = json_val
            .get_mut("paragraph_styles")
            .and_then(|s| s.as_array_mut())
        else {
            return;
        };
        for style in styles.iter_mut().filter_map(|s| s.as_object_mut()) {
            let Some(bold) = style.remove("bold") else {
                continue;
            };
            if !style.contains_key("font_weight") {
                let weight = if bold.as_bool() == Some(true) {
                    700
                } else {
                    400
                };
                style.insert("font_weight".to_string(), serde_json::json!(weight));
            }
        }
    }

    /// "1" -> "1.0.0", "1.0" -> "1.0.0"; anything else is returned unchanged.
    fn normalize_version(v: &str) -> String {
        match v.split('.').count() {
            1 => format!("{v}.0.0"),
            2 => format!("{v}.0"),
            _ => v.to_string(),
        }
    }

    fn parse_semver(v: &str) -> Result<(u32, u32, u32), StorageError> {
        let parts: Vec<&str> = v.split('.').collect();
        if parts.len() != 3 {
            return Err(StorageError::SchemaVersionMismatch {
                expected: "x.y.z format".to_string(),
                found: v.to_string(),
            });
        }
        let major = parts[0]
            .parse()
            .map_err(|_| StorageError::SchemaVersionMismatch {
                expected: "valid integer".to_string(),
                found: parts[0].to_string(),
            })?;
        let minor = parts[1]
            .parse()
            .map_err(|_| StorageError::SchemaVersionMismatch {
                expected: "valid integer".to_string(),
                found: parts[1].to_string(),
            })?;
        let patch = parts[2]
            .parse()
            .map_err(|_| StorageError::SchemaVersionMismatch {
                expected: "valid integer".to_string(),
                found: parts[2].to_string(),
            })?;
        Ok((major, minor, patch))
    }
}
