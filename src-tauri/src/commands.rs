//! Native commands: the file work a browser can't do.

use image::{ColorType, DynamicImage};
use tauri::ipc::{InvokeBody, Request, Response};

/// Bit depth per channel of the decoded source, for display only.
fn source_bits(color: ColorType) -> u32 {
    match color {
        ColorType::L8 | ColorType::La8 | ColorType::Rgb8 | ColorType::Rgba8 => 8,
        ColorType::L16 | ColorType::La16 | ColorType::Rgb16 | ColorType::Rgba16 => 16,
        ColorType::Rgb32F | ColorType::Rgba32F => 32,
        _ => 8,
    }
}

fn is_gray(color: ColorType) -> bool {
    matches!(color, ColorType::L8 | ColorType::La8 | ColorType::L16 | ColorType::La16)
}

fn is_float(color: ColorType) -> bool {
    matches!(color, ColorType::Rgb32F | ColorType::Rgba32F)
}

/// Encode a decoded image for the frontend.
///
/// Layout (little endian), 16-byte header then pixel data:
///   width u32, height u32, bits u32, flags u32
///   flags: bit 0 = float data (f32, linear light), bits 8..15 = channels (1 or 3)
/// Integer sources are sent as u16 (8-bit values scaled by 257); float sources
/// (EXR, HDR) as f32 with non-finite values replaced by 0.
pub fn encode_image(img: &DynamicImage) -> Vec<u8> {
    let (w, h) = (img.width(), img.height());
    let color = img.color();
    let float = is_float(color);
    let channels: u32 = if is_gray(color) { 1 } else { 3 };
    let bytes_per = if float { 4 } else { 2 };
    let mut out = Vec::with_capacity(16 + (w * h * channels) as usize * bytes_per);
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.extend_from_slice(&source_bits(color).to_le_bytes());
    out.extend_from_slice(&((float as u32) | (channels << 8)).to_le_bytes());
    match (float, channels) {
        (true, _) => {
            for v in img.to_rgb32f().into_raw() {
                let v = if v.is_finite() { v } else { 0.0 };
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
        (false, 1) => {
            for v in img.to_luma16().into_raw() {
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
        (false, _) => {
            for v in img.to_rgb16().into_raw() {
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
    }
    out
}

/// Decode an image from disk at full precision (PNG, TIFF, EXR, JPG, TGA, BMP).
#[tauri::command]
pub async fn decode_image(path: String) -> Result<Response, String> {
    let task = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let img = image::open(&path).map_err(|e| format!("Could not open image: {e}"))?;
        Ok(encode_image(&img))
    });
    let bytes = task.await.map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

/// Write raw bytes to a path. The body is the file content; the target path
/// travels percent-encoded in the "path" header (safe for Greek and other
/// non-ASCII folder names).
#[tauri::command]
pub fn write_file(request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("write_file expects raw bytes".into());
    };
    let encoded = request
        .headers()
        .get("path")
        .ok_or("missing path header")?
        .to_str()
        .map_err(|e| e.to_string())?;
    let path = percent_decode(encoded)?;
    std::fs::write(&path, data).map_err(|e| format!("Could not write {path}: {e}"))
}

/// Decode %XX escapes (as produced by JavaScript's encodeURIComponent).
pub fn percent_decode(s: &str) -> Result<String, String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3).ok_or("bad percent-encoding")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| "bad percent-encoding")?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "path is not valid UTF-8".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_greek_path() {
        assert_eq!(
            percent_decode("C%3A%5CUsers%5C%CE%93%CE%B9%CF%8E%CF%81%CE%B3%CE%BF%CF%82%5Cmaps").unwrap(),
            "C:\\Users\\Γιώργος\\maps"
        );
    }

    #[test]
    fn rejects_broken_escape() {
        assert!(percent_decode("abc%2").is_err());
    }
}
