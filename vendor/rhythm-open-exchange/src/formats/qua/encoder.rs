#![warn(clippy::pedantic)]
use rox::codec::Encoder;
use rox::codec::scroll::to_resetting;
use rox::error::{RoxError, RoxResult};
use rox::model::{Hitsound, Note, RoxChart, TimingPoint};

use super::types::{
    QuaAudioSample, QuaChart, QuaHitObject, QuaHitObjectType, QuaKeySound, QuaMode,
    QuaSliderVelocity, QuaTimingPoint, TimeSignature,
};

/// Encoder for Quaver maps. Quaver has no rolls: they are written as holds.
pub struct QuaEncoder;
crate::impl_format!(QuaEncoder, ["qua"]);

impl Encoder for QuaEncoder {
    fn encode_inner(chart: &RoxChart) -> RoxResult<Vec<u8>> {
        write_qua(&to_qua(chart)?)
    }
}

/// The text of a `.qua` file.
///
/// # Errors
/// Returns an error if the map can not be serialised.
pub fn write_qua(qua: &QuaChart) -> RoxResult<Vec<u8>> {
    serde_yaml::to_string(qua)
        .map(String::into_bytes)
        .map_err(|e| RoxError::Serialize(e.to_string()))
}

#[allow(clippy::cast_precision_loss)] // µs of any realistic chart are exact in f64
fn ms(us: i64) -> f64 {
    us as f64 / 1000.0
}

fn hit_object(note: &Note) -> QuaHitObject {
    // Whole milliseconds, and a hold must not lose its length to the rounding.
    let start_time = ms(note.time_us).round();
    let end_time = (note.is_hold() || note.is_burst())
        .then(|| ms(note.end_time_us()).round().max(start_time + 1.0));
    QuaHitObject {
        start_time,
        lane: note.column + 1, // Quaver lanes are 1-indexed
        end_time,
        kind: if note.is_mine() {
            QuaHitObjectType::Mine
        } else {
            QuaHitObjectType::Normal
        },
        ..QuaHitObject::default()
    }
}

/// The distinct files of `hitsounds`, and the key sound of each of them.
fn key_sounds(hitsounds: &[Hitsound]) -> (Vec<QuaAudioSample>, Vec<QuaKeySound>) {
    let mut samples: Vec<QuaAudioSample> = Vec::new();
    let sounds = hitsounds
        .iter()
        .map(|sound| {
            let index = samples
                .iter()
                .position(|sample| sample.path == sound.file.as_str())
                .unwrap_or_else(|| {
                    samples.push(QuaAudioSample {
                        path: sound.file.to_string(),
                    });
                    samples.len() - 1
                });
            QuaKeySound {
                sample: index + 1,
                volume: i32::from(sound.volume.unwrap_or(100).max(1)),
            }
        })
        .collect();
    (samples, sounds)
}

/// The Quaver map a ROX chart is written as.
///
/// # Errors
/// Returns an error for a key count Quaver does not have.
pub fn to_qua(chart: &RoxChart) -> RoxResult<QuaChart> {
    let meta = &chart.metadata;
    let mode = QuaMode::from_key_count(chart.key_count).ok_or_else(|| {
        RoxError::InvalidFormat(format!("Quaver has no {}K mode (1 to 10)", chart.key_count))
    })?;
    let id = |id: Option<u64>| id.and_then(|id| i32::try_from(id).ok()).unwrap_or(-1);
    let (custom_audio_samples, sounds) = key_sounds(&chart.hitsounds);
    let mut timing_points = Vec::new();
    let mut slider_velocities = Vec::new();
    for tp in to_resetting(chart.timing_points.clone()) {
        let start_time = ms(tp.time_us());
        match tp {
            TimingPoint::Bpm { bpm, signature, .. } => timing_points.push(QuaTimingPoint {
                start_time,
                bpm,
                signature: (signature == 3).then_some(TimeSignature::Triple),
            }),
            TimingPoint::Sv { scroll_speed, .. } => slider_velocities.push(QuaSliderVelocity {
                start_time,
                multiplier: f64::from(scroll_speed),
            }),
        }
    }
    let hit_objects = chart
        .notes
        .iter()
        .map(|note| QuaHitObject {
            key_sounds: note
                .hitsound_index
                .and_then(|index| sounds.get(usize::from(index)).cloned())
                .into_iter()
                .collect(),
            ..hit_object(note)
        })
        .collect();
    #[allow(clippy::cast_possible_truncation)] // a float to int cast saturates
    let preview_time = ms(meta.preview_time_us).round() as i32;
    Ok(QuaChart {
        qua_version: i32::from(chart.notes.iter().any(Note::is_mine)),
        audio_file: meta.audio_file.to_string(),
        preview_time,
        background_file: meta.background_file.as_ref().map(ToString::to_string),
        map_id: id(meta.chart_id),
        map_set_id: id(meta.chartset_id),
        mode,
        title: meta.title.to_string(),
        artist: meta.artist.to_string(),
        creator: meta.creator.to_string(),
        difficulty_name: meta.difficulty_name.to_string(),
        source: meta.source.as_ref().map(ToString::to_string),
        genre: meta.genre.as_ref().map(ToString::to_string),
        tags: Some(
            meta.tags
                .iter()
                .map(compact_str::CompactString::as_str)
                .collect::<Vec<_>>()
                .join(" "),
        ),
        custom_audio_samples,
        timing_points,
        slider_velocities,
        hit_objects,
        ..QuaChart::default()
    })
}
