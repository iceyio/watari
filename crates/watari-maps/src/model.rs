use std::collections::BTreeMap;

use rox::model::{NoteType, RoxChart};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Game {
    Osu,
    Quaver,
    Etterna,
    Malody,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Converted,
    Approximated,
    Dropped,
}

/// One line of the report. `chart` is `None` when it is about the whole song.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Item {
    pub level: Level,
    pub what: String,
    pub why: String,
    pub chart: Option<usize>,
}

impl Item {
    pub(crate) fn new(level: Level, what: impl Into<String>, why: impl Into<String>) -> Self {
        Self {
            level,
            what: what.into(),
            why: why.into(),
            chart: None,
        }
    }
}

/// `3 mines`, `1 mine`.
pub(crate) fn count(n: usize, singular: &str) -> String {
    if n == 1 {
        format!("1 {singular}")
    } else {
        format!("{n} {singular}s")
    }
}

/// A chart in the neutral model: a ROX chart, whose title and artist are the ones in Latin
/// letters if the source has both, and what a ROX chart has no place for.
#[derive(Debug, Clone)]
pub struct Map {
    pub game: Game,
    pub chart: RoxChart,
    pub title_original: String,
    pub artist_original: String,
    pub banner: Option<String>,
    /// Where the preview starts. `None` lets the game choose.
    pub preview_us: Option<i64>,
    /// Whistle (2), finish (4) and clap (8) per note, by start time and column. osu! and Quaver
    /// use the same bits.
    pub hit_sounds: BTreeMap<(i64, u8), u8>,
    /// What could not be read into the model, whatever the target.
    pub losses: Vec<Item>,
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
    pub creator: String,
    pub name: String,
    pub audio: String,
    pub background: Option<String>,
    pub banner: Option<String>,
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
        let mut sounds: Vec<String> = self
            .chart
            .hitsounds
            .iter()
            .map(|sound| sound.file.to_string())
            .collect();
        sounds.sort();
        sounds.dedup();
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
            creator: meta.creator.to_string(),
            name: meta.difficulty_name.to_string(),
            audio: meta.audio_file.to_string(),
            background: meta.background_file.as_ref().map(ToString::to_string),
            banner: self.banner.clone(),
            sounds,
            notes: self.chart.notes.len(),
            holds: self.notes_of(|kind| matches!(kind, NoteType::Hold { .. })),
            rolls: self.rolls(),
            mines: self.mines(),
            length_ms: (end - start) / 1000,
            bpm_min: bpms().fold(f32::MAX, f32::min),
            bpm_max: bpms().fold(0.0, f32::max),
        }
    }

    pub(crate) fn drawable(&self) -> Vec<i32> {
        let ms = |us: i64| i32::try_from(us / 1000).unwrap_or(i32::MAX);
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
