#![warn(clippy::pedantic)]
use core::mem::MaybeUninit;

use super::types::QuaChart;
use rox::error::{RoxError, RoxResult};
use unsafe_libyaml as yaml;

const MAX_FILE_SIZE: usize = 100 * 1024 * 1024;
/// `serde_yaml` refuses deeper nesting too, but only once it has scanned the whole file.
const MAX_DEPTH: usize = 128;

/// Whether lists and maps in brackets are nested deeper than [`MAX_DEPTH`]. The time to scan them
/// grows with the square of the depth, so a small file could take minutes.
fn too_deep(content: &str) -> bool {
    // Quaver writes no brackets but `[]` and `{}`, so its files are not scanned twice.
    let opened = content
        .as_bytes()
        .windows(2)
        .filter(|pair| matches!(pair[0], b'[' | b'{') && !matches!(pair[1], b']' | b'}'))
        .count();
    if opened <= MAX_DEPTH {
        return false;
    }
    let mut parser = MaybeUninit::<yaml::yaml_parser_t>::uninit();
    let parser = parser.as_mut_ptr();
    let mut depth = 0_usize;
    // SAFETY: the parser is set up before its use and deleted once after it. `content` outlives it.
    // An event is only read and deleted after a call that succeeded, which fills it.
    unsafe {
        if yaml::yaml_parser_initialize(parser).fail {
            return true;
        }
        yaml::yaml_parser_set_encoding(parser, yaml::YAML_UTF8_ENCODING);
        yaml::yaml_parser_set_input_string(parser, content.as_ptr(), content.len() as u64);
        while depth <= MAX_DEPTH {
            let mut event = MaybeUninit::<yaml::yaml_event_t>::uninit();
            let event = event.as_mut_ptr();
            // serde_yaml says what is wrong with a file that can not be scanned.
            if yaml::yaml_parser_parse(parser, event).fail {
                break;
            }
            let kind = (*event).type_;
            yaml::yaml_event_delete(event);
            match kind {
                yaml::YAML_SEQUENCE_START_EVENT | yaml::YAML_MAPPING_START_EVENT => depth += 1,
                yaml::YAML_SEQUENCE_END_EVENT | yaml::YAML_MAPPING_END_EVENT => depth -= 1,
                yaml::YAML_STREAM_END_EVENT => break,
                _ => {}
            }
        }
        yaml::yaml_parser_delete(parser);
    }
    depth > MAX_DEPTH
}

/// Parse a `.qua` file into a [`QuaChart`].
/// # Errors
/// Returns an error if data exceeds 100MB or YAML is malformed.
pub fn parse(data: &[u8]) -> RoxResult<QuaChart> {
    if data.len() > MAX_FILE_SIZE {
        return Err(RoxError::InvalidFormat(format!(
            "File too large: {} bytes (max 100MB)",
            data.len()
        )));
    }
    let content = std::str::from_utf8(data)
        .map_err(|e| RoxError::InvalidFormat(format!("Invalid UTF-8: {e}")))?;
    if too_deep(content) {
        return Err(RoxError::InvalidFormat(
            "Invalid YAML: too deeply nested".into(),
        ));
    }
    serde_yaml::from_str(content).map_err(|e| RoxError::InvalidFormat(format!("Invalid YAML: {e}")))
}
