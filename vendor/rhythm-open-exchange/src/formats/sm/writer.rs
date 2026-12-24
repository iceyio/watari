#![warn(clippy::pedantic)]
//! Text of `.sm` and `.ssc` files.
#[cfg(not(feature = "std"))]
use alloc::{
    format,
    string::{String, ToString},
    vec,
    vec::Vec,
};

use core::fmt::Write;
use rox::error::{RoxError, RoxResult};
use rox::model::RoxChart;

use super::layout::{Layout, ROWS_PER_BEAT, ROWS_PER_MEASURE};

/// The header of a simfile.
#[derive(Debug, Clone, Default)]
pub struct Song {
    pub title: String,
    pub subtitle: String,
    pub artist: String,
    pub title_translit: String,
    pub artist_translit: String,
    pub genre: String,
    pub credit: String,
    pub banner: String,
    pub background: String,
    pub music: String,
    /// Where the preview starts; StepMania picks a place when it is `None`.
    pub sample_start_us: Option<i64>,
    pub sample_length_us: i64,
}

/// One chart of an `.ssc` file.
#[derive(Debug, Clone, Default)]
pub struct Steps {
    pub key_count: u8,
    pub layout: Layout,
    /// `Beginner`, `Easy`, `Medium`, `Hard`, `Challenge` or `Edit`.
    pub difficulty: String,
    pub meter: u32,
    pub name: String,
    pub credit: String,
    /// The chart's own audio file, when it is not the song's.
    pub music: Option<String>,
}

/// The step type of a key count.
///
/// # Errors
/// Returns an error if there is none (4, 5, 6, 7 and 8 have one).
pub fn step_type(key_count: u8) -> RoxResult<&'static str> {
    match key_count {
        4 => Ok("dance-single"),
        5 => Ok("pump-single"),
        6 => Ok("dance-solo"),
        7 => Ok("kb7-single"),
        8 => Ok("dance-double"),
        other => Err(RoxError::InvalidFormat(format!(
            "simfiles have no step type for {other} columns (4, 5, 6, 7 or 8)"
        ))),
    }
}

impl Song {
    #[must_use]
    pub fn of(chart: &RoxChart) -> Self {
        let meta = &chart.metadata;
        let text = |value: &Option<_>| value.as_ref().map_or_else(String::new, ToString::to_string);
        Self {
            title: meta.title.to_string(),
            artist: meta.artist.to_string(),
            genre: text(&meta.genre),
            credit: meta.creator.to_string(),
            background: text(&meta.background_file),
            music: meta.audio_file.to_string(),
            sample_start_us: (meta.preview_time_us > 0).then_some(meta.preview_time_us),
            sample_length_us: meta.preview_duration_us,
            ..Self::default()
        }
    }
}

/// An `.ssc` file (version 0.83). Every chart has its own timing.
///
/// # Errors
/// Returns an error if a chart has a key count without a step type, or if there is no chart.
pub fn write_ssc(song: &Song, charts: &[Steps]) -> RoxResult<String> {
    let first = charts
        .first()
        .ok_or_else(|| RoxError::InvalidFormat("no chart to write".to_string()))?;
    let mut out = String::from("#VERSION:0.83;\n");
    write_song(&mut out, song);
    // What a chart without timing would use; every chart below has its own.
    write_timing(&mut out, &first.layout);
    for steps in charts {
        out.push_str("\n#NOTEDATA:;\n");
        tag(&mut out, "CHARTNAME", &steps.name);
        tag(&mut out, "STEPSTYPE", step_type(steps.key_count)?);
        tag(&mut out, "DESCRIPTION", &steps.name);
        tag(&mut out, "DIFFICULTY", &steps.difficulty);
        let _ = writeln!(out, "#METER:{};", steps.meter);
        if let Some(music) = &steps.music {
            tag(&mut out, "MUSIC", music);
        }
        tag(&mut out, "CREDIT", &steps.credit);
        write_timing(&mut out, &steps.layout);
        write_scrolls(&mut out, &steps.layout);
        let (low, high) = steps.layout.bpm_range;
        let _ = writeln!(out, "#DISPLAYBPM:{low:.6}:{high:.6};");
        out.push_str("#NOTES:\n");
        write_measures(&mut out, steps.key_count, &steps.layout);
        out.push_str(";\n");
    }
    Ok(out)
}

/// A `.sm` file of one chart. The format has no scroll velocities and no chart names.
///
/// # Errors
/// Returns an error if the key count has no step type.
pub fn write_sm(song: &Song, steps: &Steps) -> RoxResult<String> {
    let mut out = String::new();
    write_song(&mut out, song);
    write_timing(&mut out, &steps.layout);
    let _ = writeln!(
        out,
        "\n#NOTES:\n     {}:\n     {}:\n     {}:\n     {}:\n     0,0,0,0,0:",
        step_type(steps.key_count)?,
        escape(&steps.name),
        escape(&steps.difficulty),
        steps.meter
    );
    write_measures(&mut out, steps.key_count, &steps.layout);
    out.push_str(";\n");
    Ok(out)
}

/// A value on one line, its special characters escaped as StepMania itself does.
fn escape(value: &str) -> String {
    value
        .replace(['\r', '\n'], " ")
        .replace('\\', "\\\\")
        .replace(':', "\\:")
        .replace(';', "\\;")
        .replace("//", "\\/\\/")
}

fn tag(out: &mut String, name: &str, value: &str) {
    let _ = writeln!(out, "#{name}:{};", escape(value));
}

#[allow(clippy::cast_precision_loss)] // µs of any realistic chart are exact in f64
fn seconds(us: i64) -> f64 {
    us as f64 / 1_000_000.0
}

#[allow(clippy::cast_precision_loss)] // rows are far below 2^52
fn beat(row: i64) -> f64 {
    row as f64 / ROWS_PER_BEAT as f64
}

fn write_song(out: &mut String, song: &Song) {
    for (name, value) in [
        ("TITLE", &song.title),
        ("SUBTITLE", &song.subtitle),
        ("ARTIST", &song.artist),
        ("TITLETRANSLIT", &song.title_translit),
        ("ARTISTTRANSLIT", &song.artist_translit),
        ("GENRE", &song.genre),
        ("CREDIT", &song.credit),
        ("BANNER", &song.banner),
        ("BACKGROUND", &song.background),
        ("MUSIC", &song.music),
    ] {
        tag(out, name, value);
    }
    if let Some(start) = song.sample_start_us {
        let _ = writeln!(out, "#SAMPLESTART:{:.6};", seconds(start));
        if song.sample_length_us > 0 {
            let _ = writeln!(out, "#SAMPLELENGTH:{:.6};", seconds(song.sample_length_us));
        }
    }
    out.push_str("#SELECTABLE:YES;\n");
}

fn write_pairs(out: &mut String, name: &str, pairs: &[(i64, f64)]) {
    let pairs: Vec<String> = pairs
        .iter()
        .map(|(row, value)| format!("{:.6}={value:.6}", beat(*row)))
        .collect();
    let _ = writeln!(out, "#{name}:{};", pairs.join("\n,"));
}

fn write_timing(out: &mut String, layout: &Layout) {
    // Beat 0 is `start_us` into the audio: `#OFFSET` is minus that.
    let _ = writeln!(out, "#OFFSET:{:.6};", seconds(-layout.start_us));
    write_pairs(out, "BPMS", &layout.bpms);
    out.push_str("#STOPS:;\n");
}

fn write_scrolls(out: &mut String, layout: &Layout) {
    if !layout.scrolls.is_empty() {
        write_pairs(out, "SCROLLS", &layout.scrolls);
    }
}

fn write_measures(out: &mut String, key_count: u8, layout: &Layout) {
    let last = layout
        .rows
        .keys()
        .next_back()
        .map_or(0, |row| row / ROWS_PER_MEASURE);
    let columns = usize::from(key_count);
    for measure in 0..=last {
        if measure > 0 {
            out.push_str(",\n");
        }
        let start = measure * ROWS_PER_MEASURE;
        let rows: Vec<_> = layout.rows.range(start..start + ROWS_PER_MEASURE).collect();
        // The fewest lines that have one for every row used.
        let lines = [4, 8, 12, 16, 24, 32, 48, 64, 96, 192]
            .into_iter()
            .find(|lines| {
                rows.iter()
                    .all(|(row, _)| *row % (ROWS_PER_MEASURE / lines) == 0)
            })
            .unwrap_or(ROWS_PER_MEASURE);
        let mut used = rows.into_iter().peekable();
        for line in 0..lines {
            let row = start + line * (ROWS_PER_MEASURE / lines);
            let mut cells = vec!['0'; columns];
            if let Some((_, notes)) = used.next_if(|(used, _)| **used == row) {
                for (column, cell) in notes {
                    if let Some(place) = cells.get_mut(usize::from(*column)) {
                        *place = *cell;
                    }
                }
            }
            out.extend(cells);
            out.push('\n');
        }
    }
}
