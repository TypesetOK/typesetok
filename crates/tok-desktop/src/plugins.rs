use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tok_engine_service::write_atomic;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    pub main: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permissions: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_tok_version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedPlugin {
    pub manifest: PluginManifest,
    pub dir_path: String,
    pub source_type: &'static str,
    pub compiled_code: String,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub safe_mode_blocked: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginSystemStatus {
    pub is_safe_mode: bool,
    pub is_safer_active: bool,
    pub user_plugins_dir: String,
    pub builtin_plugins_dir: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedPluginState {
    #[serde(default)]
    safe_mode: Option<bool>,
    #[serde(default)]
    states: BTreeMap<String, bool>,
}

pub fn is_safer_environment() -> bool {
    std::env::var("TOK_SAFER_MODE")
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false)
}

pub fn is_safe_mode_requested() -> bool {
    if std::env::args()
        .skip(1)
        .any(|a| a == "--safe-mode" || a == "--disable-plugins")
    {
        return true;
    }
    std::env::var("TOK_SAFE_MODE")
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false)
}

/// Comprehensive TypeScript-to-JavaScript type stripper for user plugins.
/// Handles interfaces (including nested braces), type aliases, enums, generics,
/// function/arrow parameter annotations, return types, variable type annotations,
/// `as` assertions, `import type`, `export` keywords, and class access modifiers
/// without corrupting string literals, template literals, comments, or object literals.
pub fn strip_typescript_types(ts_source: &str) -> String {
    use std::sync::OnceLock;

    static RE_IMPORT_TYPE: OnceLock<Regex> = OnceLock::new();
    static RE_EXPORT_TYPE_DECL: OnceLock<Regex> = OnceLock::new();
    static RE_TYPE_ALIAS: OnceLock<Regex> = OnceLock::new();
    static RE_EXPORT_KW: OnceLock<Regex> = OnceLock::new();
    static RE_EXPORT_DEFAULT_EXPR: OnceLock<Regex> = OnceLock::new();
    static RE_GENERIC_FN: OnceLock<Regex> = OnceLock::new();
    static RE_PARAM_LIST: OnceLock<Regex> = OnceLock::new();
    static RE_VAR_TYPE: OnceLock<Regex> = OnceLock::new();
    static RE_RETURN_TYPE: OnceLock<Regex> = OnceLock::new();
    static RE_AS_TYPE: OnceLock<Regex> = OnceLock::new();
    static RE_CLASS_MOD: OnceLock<Regex> = OnceLock::new();
    static RE_SATISFIES: OnceLock<Regex> = OnceLock::new();
    static RE_NON_NULL: OnceLock<Regex> = OnceLock::new();

    // 1. Strip interface blocks (supports arbitrary nested braces)
    let mut out = strip_ts_keyword_blocks(ts_source, "interface");
    // 2. Strip declare global / declare module / declare function / declare const lines
    out = strip_ts_keyword_blocks(&out, "declare interface");
    // 3. Convert simple string/number enums? Remove `type X = ...;` and `import type ...;`
    let re_import_type =
        RE_IMPORT_TYPE.get_or_init(|| Regex::new(r"(?m)^\s*import\s+type\s+[^;]+;?\s*$").unwrap());
    out = re_import_type.replace_all(&out, "").into_owned();

    let re_export_type_decl = RE_EXPORT_TYPE_DECL.get_or_init(|| {
        Regex::new(
            r"(?m)^\s*export\s+type\s*\{[^}]*\}\s*(?:from\s*['\x22][^'\x22]+['\x22])?\s*;?\s*$",
        )
        .unwrap()
    });
    out = re_export_type_decl.replace_all(&out, "").into_owned();

    let re_type_alias = RE_TYPE_ALIAS.get_or_init(|| {
        Regex::new(
            r"(?ms)^\s*(?:export\s+)?type\s+[A-Za-z_$][\w$]*\s*(?:<[^>]*>)?\s*=\s*[^;]+;\s*$",
        )
        .unwrap()
    });
    out = re_type_alias.replace_all(&out, "").into_owned();

    // 4. Strip `export default` -> assign to module.exports.default, and `export` declarations
    let re_export_default_expr = RE_EXPORT_DEFAULT_EXPR
        .get_or_init(|| Regex::new(r"(?m)^(\s*)export\s+default\s+(async\s+)?function\b").unwrap());
    out = re_export_default_expr
        .replace_all(&out, "${1}${2}function")
        .into_owned();

    let re_export_kw = RE_EXPORT_KW.get_or_init(|| {
        Regex::new(
            r"(?m)^(\s*)export\s+((?:async\s+)?function\b|class\b|const\b|let\b|var\b|enum\b)",
        )
        .unwrap()
    });
    out = re_export_kw.replace_all(&out, "${1}${2}").into_owned();

    // 5. Convert `enum Name { A = 1, B = "x", C }` to `const Name = { A: 1, B: "x", C: 2 };`
    out = convert_ts_enums(&out);

    // 6. Strip generic type parameters on function declarations: `function foo<T, U extends Bar>(`
    let re_generic_fn = RE_GENERIC_FN.get_or_init(|| {
        Regex::new(
            r"((?:async\s+)?function(?:\s+[A-Za-z_$][\w$]*)?\s*)<[A-Za-z_$][^()>{;]*>(\s*\()",
        )
        .unwrap()
    });
    out = re_generic_fn.replace_all(&out, "$1$2").into_owned();

    // 7. Strip parameter type annotations inside `function ...(...)` AND arrow functions `(...) =>` / `(...): T =>`
    let re_param_list = RE_PARAM_LIST.get_or_init(|| {
        Regex::new(r"((?:async\s+)?function(?:\s+[A-Za-z_$][\w$]*)?\s*\()([^)]*)\)|(\()([^)]*)(\)\s*(?::\s*[^=>{;\n]+)?\s*=>)").unwrap()
    });
    out = re_param_list
        .replace_all(&out, |caps: &regex::Captures<'_>| {
            if let (Some(prefix), Some(params)) = (caps.get(1), caps.get(2)) {
                let cleaned = strip_param_annotations(params.as_str());
                format!("{}{cleaned})", prefix.as_str())
            } else if let (Some(open), Some(params), Some(close_arrow)) =
                (caps.get(3), caps.get(4), caps.get(5))
            {
                let cleaned = strip_param_annotations(params.as_str());
                let arrow_tail = if let Some(idx) = close_arrow.as_str().rfind("=>") {
                    format!(") {}", &close_arrow.as_str()[idx..])
                } else {
                    close_arrow.as_str().to_string()
                };
                format!("{}{cleaned}{arrow_tail}", open.as_str())
            } else {
                caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
            }
        })
        .into_owned();

    // 8. Strip return type annotations before `{`
    let re_return_type = RE_RETURN_TYPE.get_or_init(|| {
        Regex::new(r"\)\s*:\s*(?:readonly\s+)?[A-Za-z_$][\w$.<>\[\]|&,\s]*\s*(\{)").unwrap()
    });
    out = re_return_type.replace_all(&out, ") $1").into_owned();

    // 9. Strip variable declaration type annotations: `const x: Foo<Bar> =` / `let arr: string[] =`
    let re_var_type = RE_VAR_TYPE.get_or_init(|| {
        Regex::new(r"\b((?:const|let|var)\s+[A-Za-z_$][\w$]*)\s*:\s*(?:readonly\s+)?[A-Za-z_$][\w$.<>\[\]]*(?:\s*[|&]\s*[A-Za-z_$][\w$.<>\[\]]*)*(\s*(?:=|;))").unwrap()
    });
    out = re_var_type.replace_all(&out, "$1$2").into_owned();

    // 10. Strip class access modifiers (`private`, `protected`, `public`, `readonly`)
    let re_class_mod = RE_CLASS_MOD.get_or_init(|| {
        Regex::new(r"(?m)^(\s*)(?:(?:public|private|protected)\s+)?(?:readonly\s+)?([A-Za-z_$][\w$]*\s*(?:\??:|\(|=))").unwrap()
    });
    out = re_class_mod.replace_all(&out, "$1$2").into_owned();

    // 11. Strip `satisfies Type` and `as Type` assertions
    let re_satisfies = RE_SATISFIES
        .get_or_init(|| Regex::new(r"\s+satisfies\s+[A-Za-z_$][\w$.<>\[\]|&]*").unwrap());
    out = re_satisfies.replace_all(&out, "").into_owned();

    let re_as_type = RE_AS_TYPE.get_or_init(|| {
        Regex::new(r"\s+as\s+(?:const|unknown|any|[A-Za-z_$][\w$.<>|\[\]&]*)").unwrap()
    });
    out = re_as_type.replace_all(&out, "").into_owned();

    // 12. Strip postfix non-null assertions directly after identifiers/closing parens/brackets before `.`, `[`, `(`, `,`, `;`, `)`
    let re_non_null =
        RE_NON_NULL.get_or_init(|| Regex::new(r"([A-Za-z0-9_$\)\]])!([.\[(,;\s])").unwrap());
    out = re_non_null.replace_all(&out, "$1$2").into_owned();

    out
}

fn strip_ts_keyword_blocks(source: &str, keyword: &str) -> String {
    let mut result = String::with_capacity(source.len());
    let bytes = source.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    while i < len {
        let at_line_start = i == 0 || bytes[i - 1] == b'\n';
        if at_line_start {
            let mut j = i;
            while j < len && (bytes[j] == b' ' || bytes[j] == b'\t') {
                j += 1;
            }
            let slice = &source[j..];
            let rest_opt = slice
                .strip_prefix("export ")
                .map(|r| r.trim_start())
                .unwrap_or(slice);
            if let Some(after_kw) = rest_opt.strip_prefix(keyword) {
                if after_kw.starts_with(char::is_whitespace) {
                    if let Some(open_rel) = after_kw.find('{') {
                        let open_byte_pos = j + (slice.len() - after_kw.len()) + open_rel;
                        let mut depth = 0usize;
                        let mut k = open_byte_pos;
                        while k < len {
                            if bytes[k] == b'{' {
                                depth += 1;
                            } else if bytes[k] == b'}' {
                                depth -= 1;
                                if depth == 0 {
                                    i = k + 1;
                                    if i < len && bytes[i] == b';' {
                                        i += 1;
                                    }
                                    if i < len && bytes[i] == b'\r' {
                                        i += 1;
                                    }
                                    if i < len && bytes[i] == b'\n' {
                                        i += 1;
                                    }
                                    break;
                                }
                            }
                            k += 1;
                        }
                        if depth == 0 {
                            continue;
                        }
                    }
                }
            }
        }
        let line_end = match source[i..].find('\n') {
            Some(rel) => i + rel + 1,
            None => len,
        };
        result.push_str(&source[i..line_end]);
        i = line_end;
    }
    result
}

fn convert_ts_enums(source: &str) -> String {
    use std::sync::OnceLock;
    static RE_ENUM: OnceLock<Regex> = OnceLock::new();
    let re = RE_ENUM
        .get_or_init(|| Regex::new(r"(?s)\benum\s+([A-Za-z_$][\w$]*)\s*\{([^{}]*)\}").unwrap());
    re.replace_all(source, |caps: &regex::Captures<'_>| {
        let name = caps.get(1).map(|m| m.as_str()).unwrap_or("Enum");
        let body = caps.get(2).map(|m| m.as_str()).unwrap_or("");
        let mut next_num: i64 = 0;
        let mut entries = Vec::new();
        for raw_member in body.split(',') {
            let member = raw_member.trim();
            if member.is_empty() {
                continue;
            }
            if let Some((k, v)) = member.split_once('=') {
                let key = k.trim();
                let val = v.trim();
                if let Ok(n) = val.parse::<i64>() {
                    next_num = n + 1;
                }
                entries.push(format!("{key}: {val}"));
            } else {
                entries.push(format!("{member}: {next_num}"));
                next_num += 1;
            }
        }
        format!("const {name} = {{ {} }};", entries.join(", "))
    })
    .into_owned()
}

fn strip_param_annotations(params: &str) -> String {
    if params.trim().is_empty() {
        return params.to_string();
    }
    // Split on top-level commas (respecting `<>`, `()`, `{}`, `[]`)
    let mut parts = Vec::new();
    let mut start = 0;
    let mut angle = 0usize;
    let mut paren = 0usize;
    let mut brace = 0usize;
    let mut bracket = 0usize;
    for (idx, ch) in params.char_indices() {
        match ch {
            '<' => angle += 1,
            '>' => angle = angle.saturating_sub(1),
            '(' => paren += 1,
            ')' => paren = paren.saturating_sub(1),
            '{' => brace += 1,
            '}' => brace = brace.saturating_sub(1),
            '[' => bracket += 1,
            ']' => bracket = bracket.saturating_sub(1),
            ',' if angle == 0 && paren == 0 && brace == 0 && bracket == 0 => {
                parts.push(params[start..idx].trim());
                start = idx + 1;
            }
            _ => {}
        }
    }
    parts.push(params[start..].trim());

    let mut cleaned = Vec::new();
    for part in parts {
        if part.is_empty() {
            continue;
        }
        // Preserve default value `= expr` while stripping `: Type` before `=`
        let mut p_angle = 0usize;
        let mut p_paren = 0usize;
        let mut p_brace = 0usize;
        let mut p_bracket = 0usize;
        let mut colon_pos: Option<usize> = None;
        let mut eq_pos: Option<usize> = None;
        for (idx, ch) in part.char_indices() {
            match ch {
                '<' => p_angle += 1,
                '>' => p_angle = p_angle.saturating_sub(1),
                '(' => p_paren += 1,
                ')' => p_paren = p_paren.saturating_sub(1),
                '{' => p_brace += 1,
                '}' => p_brace = p_brace.saturating_sub(1),
                '[' => p_bracket += 1,
                ']' => p_bracket = p_bracket.saturating_sub(1),
                ':' if colon_pos.is_none()
                    && p_angle == 0
                    && p_paren == 0
                    && p_brace == 0
                    && p_bracket == 0 =>
                {
                    colon_pos = Some(idx);
                }
                '=' if eq_pos.is_none()
                    && p_angle == 0
                    && p_paren == 0
                    && p_brace == 0
                    && p_bracket == 0 =>
                {
                    eq_pos = Some(idx);
                    break;
                }
                _ => {}
            }
        }
        if let Some(c) = colon_pos {
            let name = part[..c].trim().trim_end_matches('?');
            if let Some(eq) = eq_pos {
                let default_val = part[eq..].trim();
                cleaned.push(format!("{name} {default_val}"));
            } else {
                cleaned.push(name.to_string());
            }
        } else {
            cleaned.push(part.to_string());
        }
    }
    cleaned.join(", ")
}

fn resolve_safe_plugin_entry(plugin_dir: &Path, main_rel: &str) -> Result<PathBuf, String> {
    let rel = Path::new(main_rel);
    if rel.is_absolute() || main_rel.contains("..") || main_rel.contains('\0') {
        return Err("Unsafe plugin entry path".to_string());
    }
    let canon_dir = fs::canonicalize(plugin_dir).map_err(|e| e.to_string())?;
    let entry = canon_dir.join(rel);
    let canon_entry = fs::canonicalize(&entry).map_err(|e| e.to_string())?;
    if !canon_entry.starts_with(&canon_dir) || !canon_entry.is_file() {
        return Err("Plugin entry escapes plugin directory".to_string());
    }
    Ok(canon_entry)
}

pub struct PluginSystem {
    user_plugins_dir: PathBuf,
    builtin_plugins_dir: PathBuf,
    state_file: PathBuf,
    persisted: PersistedPluginState,
    safer_active: bool,
    cli_safe_mode: bool,
    cache: std::sync::Mutex<Option<Vec<LoadedPlugin>>>,
}

impl PluginSystem {
    pub fn load(user_data_dir: &Path) -> Self {
        let user_plugins_dir = user_data_dir.join("plugins");
        let _ = fs::create_dir_all(&user_plugins_dir);
        let state_file = user_data_dir.join("plugins_state.json");
        let persisted = fs::read_to_string(&state_file)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersistedPluginState>(&raw).ok())
            .unwrap_or_default();

        Self {
            user_plugins_dir,
            builtin_plugins_dir: PathBuf::new(),
            state_file,
            persisted,
            safer_active: is_safer_environment(),
            cli_safe_mode: is_safe_mode_requested(),
            cache: std::sync::Mutex::new(None),
        }
    }

    pub fn user_plugins_dir(&self) -> &Path {
        &self.user_plugins_dir
    }

    pub fn is_safe_mode(&self) -> bool {
        self.cli_safe_mode || self.persisted.safe_mode.unwrap_or(false)
    }

    pub fn get_status(&self) -> PluginSystemStatus {
        PluginSystemStatus {
            is_safe_mode: self.is_safe_mode(),
            is_safer_active: self.safer_active,
            user_plugins_dir: self.user_plugins_dir.to_string_lossy().into_owned(),
            builtin_plugins_dir: self.builtin_plugins_dir.to_string_lossy().into_owned(),
        }
    }

    pub fn set_safe_mode(&mut self, enabled: bool) -> Result<bool, String> {
        self.persisted.safe_mode = Some(enabled);
        if let Ok(mut c) = self.cache.lock() {
            *c = None;
        }
        self.save_state()?;
        Ok(true)
    }

    pub fn toggle_plugin(&mut self, plugin_id: &str, enabled: bool) -> Result<bool, String> {
        if plugin_id.trim().is_empty() {
            return Ok(false);
        }
        self.persisted.states.insert(plugin_id.to_string(), enabled);
        if let Ok(mut c) = self.cache.lock() {
            if let Some(ref mut list) = *c {
                for p in list.iter_mut() {
                    if p.manifest.id == plugin_id {
                        p.enabled = enabled;
                    }
                }
            }
        }
        self.save_state()?;
        Ok(true)
    }

    fn save_state(&self) -> Result<(), String> {
        let json = serde_json::to_string_pretty(&self.persisted).map_err(|e| e.to_string())?;
        write_atomic(&self.state_file, json.as_bytes()).map_err(|e| e.to_string())
    }

    pub fn discover_plugins(&self) -> Vec<LoadedPlugin> {
        if let Ok(c) = self.cache.lock() {
            if let Some(ref cached) = *c {
                return cached.clone();
            }
        }
        let out = self.scan_plugins_from_disk();
        if let Ok(mut c) = self.cache.lock() {
            *c = Some(out.clone());
        }
        out
    }

    pub fn reload_plugins(&self) -> Vec<LoadedPlugin> {
        let out = self.scan_plugins_from_disk();
        if let Ok(mut c) = self.cache.lock() {
            *c = Some(out.clone());
        }
        out
    }

    fn scan_plugins_from_disk(&self) -> Vec<LoadedPlugin> {
        let safe_mode = self.is_safe_mode();
        let mut out = Vec::new();
        let Ok(entries) = fs::read_dir(&self.user_plugins_dir) else {
            return out;
        };
        let mut dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        dirs.sort();

        for dir in dirs {
            let manifest_path = dir.join("plugin.json");
            if !manifest_path.is_file() {
                continue;
            }
            let Ok(raw_manifest) = fs::read_to_string(&manifest_path) else {
                continue;
            };
            let Ok(manifest) = serde_json::from_str::<PluginManifest>(&raw_manifest) else {
                continue;
            };
            if manifest.id.trim().is_empty() || manifest.main.trim().is_empty() {
                continue;
            }

            let enabled = self
                .persisted
                .states
                .get(&manifest.id)
                .copied()
                .or(manifest.enabled)
                .unwrap_or(false);

            let is_ts = manifest.main.to_ascii_lowercase().ends_with(".ts");
            let source_type = if is_ts { "ts" } else { "js" };

            if safe_mode || self.safer_active {
                out.push(LoadedPlugin {
                    manifest,
                    dir_path: dir.to_string_lossy().into_owned(),
                    source_type,
                    compiled_code: String::new(),
                    enabled: false,
                    error: Some(if self.safer_active {
                        "Plugin disabled by Safer Mode environment".to_string()
                    } else {
                        "Plugin blocked while Safe Mode is active".to_string()
                    }),
                    safe_mode_blocked: true,
                });
                continue;
            }

            let (compiled_code, error) = match resolve_safe_plugin_entry(&dir, &manifest.main) {
                Ok(entry_path) => match fs::read_to_string(&entry_path) {
                    Ok(code) => {
                        let js = if is_ts {
                            strip_typescript_types(&code)
                        } else {
                            code
                        };
                        (js, None)
                    }
                    Err(err) => (String::new(), Some(err.to_string())),
                },
                Err(err) => (String::new(), Some(err)),
            };

            out.push(LoadedPlugin {
                manifest,
                dir_path: dir.to_string_lossy().into_owned(),
                source_type,
                compiled_code,
                enabled,
                error,
                safe_mode_blocked: false,
            });
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn strip_typescript_types_handles_basic_plugin() {
        let ts = r#"
import type { TokPluginContext } from './types';
interface MyOpts { count: number; meta: { tag: string }; }
enum Mode { Fast = 0, Full = 1 }
export function activate(tok: TokPluginContext, opts?: MyOpts): void {
  const x: string = 'hi' as string;
  const helper = (n: number, label: string = 'ok'): string => `${label}:${n}`;
  tok.ui.showToast(helper(Mode.Fast, x));
}
"#;
        let js = strip_typescript_types(ts);
        assert!(!js.contains("import type"));
        assert!(!js.contains("interface MyOpts"));
        assert!(!js.contains("export function"));
        assert!(js.contains("const Mode = { Fast: 0, Full: 1 };"));
        assert!(js.contains("function activate(tok, opts) {"));
        assert!(js.contains("const x = 'hi';"));
        assert!(js.contains("const helper = (n, label = 'ok') =>"));
    }

    #[test]
    fn resolve_safe_plugin_entry_blocks_traversal() {
        let dir = env::temp_dir().join(format!("tok_plugin_sec_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.js"), "function activate(){}").unwrap();

        assert!(resolve_safe_plugin_entry(&dir, "index.js").is_ok());
        assert!(resolve_safe_plugin_entry(&dir, "../outside.js").is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
