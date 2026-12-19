#[derive(serde::Serialize)]
pub struct SystemFont {
    pub name: String,
    pub family: String,
}

fn collect_family_names() -> Option<Vec<String>> {
    let collection = font_enumeration::Collection::new().ok()?;
    let mut out: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for font in collection.all() {
        let family = font.family_name.trim().to_string();
        if family.is_empty() {
            continue;
        }
        if seen.insert(family.to_ascii_lowercase()) {
            out.push(family);
        }
    }
    if out.is_empty() {
        return None;
    }
    out.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    Some(out)
}

#[cfg(windows)]
fn fallback_from_registry() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for key in [
        r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
        r"HKCU\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
    ] {
        let Ok(output) = std::process::Command::new("reg")
            .args(["query", key])
            .output()
        else {
            continue;
        };
        if !output.status.success() {
            continue;
        }
        let text = String::from_utf8_lossy(&output.stdout);
        for line in text.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('H') {
                continue;
            }
            let Some((name_part, _)) = trimmed.split_once("REG_SZ") else {
                continue;
            };
            let name = strip_style_suffix(name_part.trim());
            if name.is_empty() {
                continue;
            }
            if seen.insert(name.to_ascii_lowercase()) {
                out.push(name);
            }
        }
    }
    out.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    out
}

fn strip_style_suffix(raw: &str) -> String {
    let cleaned = raw
        .trim_end_matches("(TrueType)")
        .trim_end_matches("(OpenType)")
        .trim_end_matches("(All res)")
        .trim_end_matches("(Type 1)")
        .trim()
        .to_string();
    let cleaned = cleaned.split(" & ").next().unwrap_or("").trim().to_string();
    let mut name = cleaned;
    loop {
        let before = name.clone();
        for style in [
            "Bold", "Italic", "Light", "Medium", "Black", "Heavy", "SemiBold",
            "Semibold", "ExtraBold", "Thin", "Regular", "Book", "Oblique",
            "Narrow", "Condensed", "Cond", "Normal",
        ] {
            if let Some(stripped) = name.strip_suffix(style) {
                name = stripped.trim().to_string();
            }
        }
        if name == before {
            break;
        }
    }
    name.trim_start_matches('@').trim().to_string()
}

#[cfg(not(windows))]
fn fallback_from_registry() -> Vec<String> {
    Vec::new()
}

#[tauri::command]
pub fn list_system_fonts() -> Result<Vec<SystemFont>, String> {
    let names = collect_family_names().unwrap_or_else(|| {
        let fallback = fallback_from_registry();
        fallback
    });
    Ok(names
        .into_iter()
        .map(|name| SystemFont {
            family: name.clone(),
            name,
        })
        .collect())
}