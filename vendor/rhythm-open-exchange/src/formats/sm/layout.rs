#![warn(clippy::pedantic)]
//! Where the notes, BPM changes and scroll velocities of a chart fall on the rows of a simfile.
//!
//! A simfile has 48 rows per beat and stores beats, not times. The times of other games are free,
//! so a note moves to the nearest row: at most half a row, `625 / BPM` ms (BPMs under 60 are doubled). BPM changes would add
//! their own rounding, one on top of the other. To prevent that:
//!
//! - every BPM change is put on a whole beat, so the notes after it keep the colour of their snap;
//! - if that misses the time of the change by more than [`TOLERANCE_US`], the last beat before it
//!   is made exactly as long as needed (with the opposite scroll velocity, so it looks the same).
//!   It is split in two rather than stretched by more than 5%, which would push its rows apart;
//! - a smaller miss is carried to the next change, never added to.
//!
//! A note is thus at most 1.05 × half a row plus [`TOLERANCE_US`] off.
#[cfg(not(feature = "std"))]
use alloc::{collections::BTreeMap, format, vec::Vec};
#[cfg(feature = "std")]
use std::collections::BTreeMap;

use rox::error::{RoxError, RoxResult};
use rox::model::{Note, NoteType, RoxChart, TimingPoint};

pub const ROWS_PER_BEAT: i64 = 48;
pub const ROWS_PER_MEASURE: i64 = 192;
/// How far a BPM change may be from its time before the beat ahead of it is adjusted.
pub const TOLERANCE_US: f64 = 500.0;
/// About 6 hours at 1000 BPM. A longer chart is a broken one, and writing it would fill the memory.
const MAX_ROW: i64 = 100_000 * ROWS_PER_MEASURE;
/// BPMs are doubled or halved into this range, scroll velocities the other way round: below it
/// the rows are too far apart.
const BPM_RANGE: (f64, f64) = (60.0, 1000.0);
/// The longest an adjusted beat may be, in beats.
const MAX_STRETCH: f64 = 1.05;

/// A stretch of constant tempo.
#[derive(Debug, Clone, Copy)]
struct Segment {
    row: i64,
    time_us: f64,
    bpm: f64,
    /// The scroll velocity that makes this BPM look like the chart's.
    scroll: f64,
}

impl Segment {
    fn us_per_row(&self) -> f64 {
        #[allow(clippy::cast_precision_loss)] // 48
        let rows = ROWS_PER_BEAT as f64;
        60_000_000.0 / self.bpm / rows
    }
}

/// A chart on the rows of a simfile.
#[derive(Debug, Clone, Default)]
pub struct Layout {
    /// The time of row 0 in the audio; `#OFFSET` is minus this.
    pub start_us: i64,
    /// `(row, BPM)`, the first on row 0.
    pub bpms: Vec<(i64, f64)>,
    /// `(row, ratio)`, empty when the velocity is always 1.
    pub scrolls: Vec<(i64, f64)>,
    /// The note characters of every row that has any: `(column, character)`.
    pub rows: BTreeMap<i64, Vec<(u8, char)>>,
    /// The lowest and highest BPM of the chart itself.
    pub bpm_range: (f64, f64),
    /// The largest distance between a note's start or end and its row, in microseconds. Notes
    /// counted below are not part of it.
    pub max_error_us: f64,
    /// Notes put on a later row than their own, which another note of the column had taken.
    pub moved: usize,
    /// Holds that end earlier because the next note of their column starts before their end.
    pub shortened: usize,
}

impl Layout {
    /// # Errors
    /// Returns an error if the chart has no BPM or is too long.
    pub fn new(chart: &RoxChart) -> RoxResult<Self> {
        let bpms: Vec<(i64, f64)> = chart
            .timing_points
            .iter()
            .filter_map(|tp| Some((tp.time_us(), f64::from(tp.bpm_value()?))))
            .filter(|(_, bpm)| bpm.is_finite() && *bpm > 0.0)
            .collect();
        let Some(&(start_us, _)) = bpms.first() else {
            return Err(RoxError::NoBpmTimingPoint);
        };
        let segments = segments(&bpms);
        let mut layout = Self {
            start_us,
            bpm_range: bpms
                .iter()
                .fold((f64::MAX, 0.0_f64), |(low, high), (_, bpm)| {
                    (low.min(*bpm), high.max(*bpm))
                }),
            ..Self::default()
        };
        for segment in &segments {
            if layout
                .bpms
                .last()
                .is_none_or(|(_, bpm)| (bpm - segment.bpm).abs() > 1e-6)
            {
                layout.bpms.push((segment.row, segment.bpm));
            }
        }
        layout.place_scrolls(chart, &segments);
        layout.place_notes(chart, &segments);
        let last_row = layout.rows.keys().next_back().copied().unwrap_or(0);
        if last_row.max(segments.last().map_or(0, |s| s.row)) > MAX_ROW {
            return Err(RoxError::InvalidFormat(
                "the chart is too long for a simfile (more than 100000 measures)".into(),
            ));
        }
        Ok(layout)
    }

    #[allow(clippy::float_cmp)] // an unchanged velocity is the same float
    fn place_scrolls(&mut self, chart: &RoxChart, segments: &[Segment]) {
        // Per row: the correction of its segment and the velocity set there.
        let mut changes: BTreeMap<i64, (Option<f64>, Option<f64>)> = BTreeMap::new();
        for segment in segments {
            changes.entry(segment.row).or_default().0 = Some(segment.scroll);
        }
        for tp in &chart.timing_points {
            if let TimingPoint::Sv {
                time_us,
                scroll_speed,
            } = tp
            {
                let row = nearest_row(segments, *time_us).0.max(0);
                changes.entry(row).or_default().1 = Some(f64::from(*scroll_speed));
            }
        }
        let (mut correction, mut velocity, mut written) = (1.0, 1.0, 1.0);
        for (row, (new_correction, new_velocity)) in changes {
            correction = new_correction.unwrap_or(correction);
            velocity = new_velocity.unwrap_or(velocity);
            if correction * velocity != written {
                written = correction * velocity;
                self.scrolls.push((row, written));
            }
        }
        // StepMania takes the velocity of the first change for everything before it.
        if self.scrolls.first().is_some_and(|(row, _)| *row > 0) {
            self.scrolls.insert(0, (0, 1.0));
        }
    }

    fn place_notes(&mut self, chart: &RoxChart, segments: &[Segment]) {
        let mut columns: BTreeMap<u8, Vec<&Note>> = BTreeMap::new();
        for note in &chart.notes {
            columns.entry(note.column).or_default().push(note);
        }
        for (column, mut notes) in columns {
            notes.sort_by_key(|note| note.time_us);
            let mut free = 0;
            for (index, note) in notes.iter().enumerate() {
                let (nearest, error) = nearest_row(segments, note.time_us);
                let row = nearest.max(free);
                if row == nearest {
                    self.max_error_us = self.max_error_us.max(error);
                } else {
                    self.moved += 1;
                }
                let head = match note.note_type {
                    NoteType::Tap => '1',
                    NoteType::Mine => 'M',
                    NoteType::Hold { .. } => '2',
                    NoteType::Burst { .. } => '4',
                };
                self.put(row, column, head);
                free = row.saturating_add(1);
                if !matches!(
                    note.note_type,
                    NoteType::Hold { .. } | NoteType::Burst { .. }
                ) {
                    continue;
                }
                let end_us = note.end_time_us();
                let (nearest_end, error) = nearest_row(segments, end_us);
                let next = notes.get(index + 1).map(|next| next.time_us);
                // The next note keeps its row; the tail gives way.
                let limit = next.map_or(i64::MAX, |time| nearest_row(segments, time).0.saturating_sub(1));
                let tail = nearest_end.min(limit).max(row.saturating_add(1));
                if next.is_some_and(|time| time < end_us) {
                    self.shortened += 1;
                } else if tail == nearest_end {
                    self.max_error_us = self.max_error_us.max(error);
                }
                self.put(tail, column, '3');
                free = tail.saturating_add(1);
            }
        }
    }

    fn put(&mut self, row: i64, column: u8, cell: char) {
        self.rows.entry(row).or_default().push((column, cell));
    }
}

/// Lays the BPM points out on whole beats.
fn segments(bpms: &[(i64, f64)]) -> Vec<Segment> {
    #[allow(clippy::cast_precision_loss)] // µs of any realistic chart are exact in f64
    let mut time_us = bpms[0].0 as f64;
    let mut row = 0;
    let mut result = Vec::with_capacity(bpms.len());
    for (index, &(_, real_bpm)) in bpms.iter().enumerate() {
        let mut bpm = real_bpm;
        while bpm < BPM_RANGE.0 {
            bpm *= 2.0;
        }
        while bpm > BPM_RANGE.1 {
            bpm /= 2.0;
        }
        let segment = Segment {
            row,
            time_us,
            bpm,
            scroll: real_bpm / bpm,
        };
        let Some(&(next, _)) = bpms.get(index + 1) else {
            result.push(segment);
            break;
        };
        #[allow(clippy::cast_precision_loss)] // µs of any realistic chart are exact in f64
        let next = next as f64;
        let length = next - time_us;
        if length < 1000.0 {
            // Under a millisecond nothing of it can be heard or seen: the next point takes over.
            continue;
        }
        let beat = 60_000_000.0 / bpm;
        let beats = (length / beat).round().max(1.0);
        #[allow(clippy::cast_possible_truncation)] // a float to int cast saturates
        let mut rows = (beats as i64).saturating_mul(ROWS_PER_BEAT);
        if (beats * beat - length).abs() <= TOLERANCE_US {
            result.push(segment);
            time_us += beats * beat;
        } else {
            let whole = (beats - 1.0) * beat;
            if beats > 1.0 {
                result.push(segment);
            }
            let rest = length - whole;
            let split = if rest > beat * MAX_STRETCH { 2 } else { 1 };
            let bpm = 60_000_000.0 * f64::from(split) / rest;
            let whole_rows = rows - ROWS_PER_BEAT;
            rows = whole_rows + ROWS_PER_BEAT * i64::from(split);
            result.push(Segment {
                row: row + whole_rows,
                time_us: time_us + whole,
                bpm,
                scroll: real_bpm / bpm,
            });
            time_us = next;
        }
        row = row.saturating_add(rows);
        if row > MAX_ROW {
            // Refused by the caller; no need to go on.
            result.push(Segment {
                row,
                time_us,
                bpm,
                scroll: 1.0,
            });
            break;
        }
    }
    result
}

/// The row nearest to a time, and how far it is in microseconds.
fn nearest_row(segments: &[Segment], time_us: i64) -> (i64, f64) {
    #[allow(clippy::cast_precision_loss)] // µs of any realistic chart are exact in f64
    let time = time_us as f64;
    let index = segments
        .partition_point(|s| s.time_us <= time)
        .saturating_sub(1);
    let segment = &segments[index];
    let rows = ((time - segment.time_us) / segment.us_per_row()).round();
    let error = (segment.time_us + rows * segment.us_per_row() - time).abs();
    #[allow(clippy::cast_possible_truncation)] // a float to int cast saturates
    (segment.row.saturating_add(rows as i64), error)
}
