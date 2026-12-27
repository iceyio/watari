use std::collections::{BTreeMap, BTreeSet};

use rox::model::{NoteType, RoxChart};
use serde::{Deserialize, Serialize};

use crate::samples::Samples;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Game {
    Osu,
    Quaver,
    Etterna,
    Malody,
}

#[derive(Debug, Clone)]
pub struct Map {
    pub game: Game,
    pub chart: RoxChart,
    pub title_original: String,
    pub artist_original: String,
    pub subtitle: String,
    pub banner: Option<String>,
    /// Where the preview starts. `None` lets the game choose.
    pub preview_us: Option<i64>,
    pub audio_lead_in_ms: i32,
    pub od: Option<f32>,
    pub hp: Option<f32>,
    /// Whistle (2), finish (4) and clap (8) per note, by start time and column, with normal (1) if it
    /// sounds with them. Notes without them are not here. osu! and Quaver use the same bits.
    pub hit_sounds: BTreeMap<(i64, u8), u8>,
    /// All sounds that an osu! map brings along. Many of the files are missing as a rule, and the game
    /// then takes those of the skin.
    pub samples: Samples,
}

/// What the page shows about a chart.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub game: Game,
    pub keys: u8,
    pub title: String,
    pub title_original: String,
    pub artist: String,
    pub artist_original: String,
    pub subtitle: String,
    pub source: String,
    pub tags: String,
    pub genre: String,
    pub creator: String,
    pub name: String,
    pub audio: String,
    pub background: Option<String>,
    pub banner: Option<String>,
    pub preview_ms: Option<i64>,
    pub audio_lead_in_ms: i32,
    pub od: Option<f32>,
    pub hp: Option<f32>,
    pub sounds: Vec<String>,
    pub notes: usize,
    pub holds: usize,
    pub rolls: usize,
    pub mines: usize,
    pub length_ms: i64,
    pub bpm_min: f32,
    pub bpm_max: f32,
}

impl Map {
    pub(crate) fn notes_of(&self, kind: impl Fn(&NoteType) -> bool) -> usize {
        self.chart
            .notes
            .iter()
            .filter(|note| kind(&note.note_type))
            .count()
    }

    pub(crate) fn rolls(&self) -> usize {
        self.notes_of(|kind| matches!(kind, NoteType::Burst { .. }))
    }

    pub(crate) fn mines(&self) -> usize {
        self.notes_of(|kind| matches!(kind, NoteType::Mine))
    }

    pub fn summary(&self) -> Summary {
        let meta = &self.chart.metadata;
        let bpms = || {
            self.chart
                .timing_points
                .iter()
                .filter_map(rox::TimingPoint::bpm_value)
        };
        let sounds = self
            .chart
            .hitsounds
            .iter()
            .map(|sound| &sound.file)
            .chain(
                self.samples
                    .values()
                    .flatten()
                    .map(|(_, sound)| &sound.file),
            )
            .collect::<BTreeSet<_>>()
            .into_iter()
            .map(ToString::to_string)
            .collect();
        let start = self
            .chart
            .notes
            .iter()
            .map(|note| note.time_us)
            .min()
            .unwrap_or(0);
        let end = self
            .chart
            .notes
            .iter()
            .map(rox::Note::end_time_us)
            .max()
            .unwrap_or(0);
        Summary {
            game: self.game,
            keys: self.chart.key_count,
            title: meta.title.to_string(),
            title_original: self.title_original.clone(),
            artist: meta.artist.to_string(),
            artist_original: self.artist_original.clone(),
            subtitle: self.subtitle.clone(),
            source: meta.source.as_deref().unwrap_or("").to_string(),
            tags: meta
                .tags
                .iter()
                .map(AsRef::<str>::as_ref)
                .collect::<Vec<_>>()
                .join(" "),
            genre: meta.genre.as_deref().unwrap_or("").to_string(),
            creator: meta.creator.to_string(),
            name: meta.difficulty_name.to_string(),
            audio: meta.audio_file.to_string(),
            background: meta.background_file.as_ref().map(ToString::to_string),
            banner: self.banner.clone(),
            preview_ms: self.preview_us.map(|us| us / 1000),
            audio_lead_in_ms: self.audio_lead_in_ms,
            od: self.od,
            hp: self.hp,
            sounds,
            notes: self.chart.notes.len(),
            holds: self.notes_of(|kind| matches!(kind, NoteType::Hold { .. })),
            rolls: self.rolls(),
            mines: self.mines(),
            length_ms: end.saturating_sub(start) / 1000,
            bpm_min: bpms().fold(f32::MAX, f32::min),
            bpm_max: bpms().fold(0.0, f32::max),
        }
    }

    pub(crate) fn drawable(&self) -> Vec<i32> {
        #[allow(clippy::cast_possible_truncation)] // clamped to i32 range
        let ms = |us: i64| (us / 1000).clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32;
        self.chart
            .notes
            .iter()
            .flat_map(|note| {
                let kind = match note.note_type {
                    NoteType::Tap => 0,
                    NoteType::Hold { .. } => 1,
                    NoteType::Burst { .. } => 2,
                    NoteType::Mine => 3,
                };
                [
                    ms(note.time_us),
                    ms(note.end_time_us()),
                    i32::from(note.column),
                    kind,
                ]
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rox::model::Note;

    #[test]
    fn drawable_clamps_both_ends_to_i32() {
        let mut chart = rox::model::RoxChart::new(4);
        chart.notes.push(Note::tap(i64::MIN, 0));
        chart.notes.push(Note::tap(i64::MAX, 1));
        let map = Map {
            game: Game::Osu,
            title_original: String::new(),
            artist_original: String::new(),
            subtitle: String::new(),
            banner: None,
            preview_us: None,
            audio_lead_in_ms: 0,
            od: None,
            hp: None,
            hit_sounds: BTreeMap::new(),
            samples: BTreeMap::new(),
            chart,
        };
        let drawn = map.drawable();
        assert_eq!(drawn[0], i32::MIN);
        assert_eq!(drawn[4], i32::MAX);
    }
}
