#![warn(clippy::pedantic)]
use std::collections::HashMap;

use rox::codec::Decoder;
use rox::codec::scroll::from_resetting;
use rox::error::RoxResult;
use rox::model::{Hitsound, Metadata, Note, RoxChart, TimingPoint};

use super::parser;
use super::types::{QuaChart, QuaHitObjectType};

pub struct QuaDecoder;
crate::impl_format!(QuaDecoder, ["qua"]);

impl Decoder for QuaDecoder {
    fn decode_inner(data: &[u8]) -> RoxResult<RoxChart> {
        let qua = parser::parse(data)?;
        Ok(from_qua(&qua))
    }
}

/// The ROX chart of a parsed map, not validated.
#[must_use]
pub fn from_qua(qua: &QuaChart) -> RoxChart {
    let mut chart = RoxChart::new(qua.key_count());
    chart.metadata = build_metadata(qua);
    chart.timing_points = build_timing_points(qua);
    build_notes(qua, &mut chart);
    chart
}

const MAX_US: i64 = i32::MAX as i64 * 1000;

/// Converts milliseconds to microseconds, bounded to `[-MAX_US, MAX_US]`.
#[must_use]
pub fn us(ms: f64) -> i64 {
    if !ms.is_finite() {
        return 0;
    }
    #[allow(clippy::cast_possible_truncation)] // ms→µs i64: a float to int cast saturates
    let us = (ms * 1000.0).round() as i64;
    us.clamp(-MAX_US, MAX_US)
}

fn build_metadata(qua: &QuaChart) -> Metadata {
    Metadata {
        #[allow(clippy::cast_sign_loss)] // value is non-negative in valid input
        chart_id: if qua.map_id > 0 {
            Some(qua.map_id as u64)
        } else {
            None
        },
        #[allow(clippy::cast_sign_loss)] // value is non-negative in valid input
        chartset_id: if qua.map_set_id > 0 {
            Some(qua.map_set_id as u64)
        } else {
            None
        },
        title: qua.title.clone().into(),
        artist: qua.artist.clone().into(),
        creator: qua.creator.clone().into(),
        difficulty_name: qua.difficulty_name.clone().into(),
        audio_file: qua.audio_file.clone().into(),
        background_file: qua.background_file.clone().map(Into::into),
        preview_time_us: i64::from(qua.preview_time) * 1000,
        source: qua.source.clone().map(Into::into),
        genre: qua.genre.clone().map(Into::into),
        tags: qua
            .tags
            .as_deref()
            .unwrap_or("")
            .split_whitespace()
            .map(Into::into)
            .collect(),
        ..Metadata::default()
    }
}

fn build_timing_points(qua: &QuaChart) -> Vec<TimingPoint> {
    let mut points: Vec<TimingPoint> = qua
        .timing_points
        .iter()
        .filter(|tp| tp.bpm.is_finite() && tp.bpm > 0.0)
        .map(|tp| TimingPoint::Bpm {
            time_us: us(tp.start_time),
            bpm: tp.bpm,
            signature: tp.signature.unwrap_or_default().beats(),
        })
        .collect();
    #[allow(clippy::cast_possible_truncation)] // precision loss acceptable for SV values
    points.extend(
        qua.slider_velocities
            .iter()
            .map(|sv| TimingPoint::sv(us(sv.start_time), sv.multiplier as f32)),
    );
    if qua.bpm_does_not_affect_sv {
        points.sort_by_key(TimingPoint::time_us);
        let end = qua
            .hit_objects
            .iter()
            .map(|ho| us(ho.hold_end().unwrap_or(ho.start_time)))
            .max()
            .unwrap_or(0);
        let base = common_bpm(
            end,
            qua.timing_points
                .iter()
                .map(|tp| (us(tp.start_time), tp.bpm)),
        );
        divide_by_bpm(&points, qua.initial_scroll_velocity, base)
    } else {
        from_resetting(points)
    }
}

/// The scroll points of a map whose velocities do not depend on the BPM, made relative to it:
/// ROX, like osu!, scrolls at BPM × velocity. A velocity of 1 there is 1 at the `base` BPM.
#[allow(clippy::float_cmp)] // an unchanged velocity is the same float
fn divide_by_bpm(points: &[TimingPoint], initial: f32, base: f32) -> Vec<TimingPoint> {
    let mut result = Vec::with_capacity(points.len());
    let mut bpm = points
        .iter()
        .find_map(TimingPoint::bpm_value)
        .unwrap_or(base);
    let (mut velocity, mut written) = (initial, 1.0);
    let relative = |velocity: f32, bpm: f32| velocity * (base / bpm);
    if relative(velocity, bpm) != written && initial.is_finite() {
        written = relative(velocity, bpm);
        let start = points.first().map_or(0, TimingPoint::time_us).min(0);
        result.push(TimingPoint::sv(start, written));
    }
    for group in points.chunk_by(|a, b| a.time_us() == b.time_us()) {
        for tp in group {
            if let Some(value) = tp.bpm_value() {
                bpm = value;
                result.push(tp.clone());
            }
            velocity = tp.scroll_speed().unwrap_or(velocity);
        }
        if relative(velocity, bpm) != written {
            written = relative(velocity, bpm);
            result.push(TimingPoint::sv(group[0].time_us(), written));
        }
    }
    result.sort_by_key(TimingPoint::time_us);
    result
}

/// The BPM that lasts longest up to `end_us`, with the first seen breaking ties.
#[must_use]
pub fn common_bpm(end_us: i64, points: impl IntoIterator<Item = (i64, f32)>) -> f32 {
    let mut points: Vec<(i64, f32)> = points
        .into_iter()
        .filter(|&(_, bpm)| bpm.is_finite() && bpm > 0.0)
        .collect();
    points.sort_by_key(|point| point.0);
    let mut lengths: HashMap<u32, (usize, f32, i64)> = HashMap::new();
    for (index, &(time, bpm)) in points.iter().enumerate() {
        // The first BPM also covers what comes before it.
        let start = if index == 0 { 0 } else { time };
        let next = points
            .get(index + 1)
            .map_or(end_us, |point| point.0.min(end_us));
        let length = next.saturating_sub(start).max(0);
        let entry = lengths.entry(bpm.to_bits()).or_insert((index, bpm, 0));
        entry.2 = entry.2.saturating_add(length);
    }
    // The first of equals, not the last as `max_by_key` would give.
    lengths
        .values()
        .max_by_key(|&&(first, _, length)| (length, core::cmp::Reverse(first)))
        .map_or(120.0, |&(_, bpm, _)| bpm)
}

fn build_notes(qua: &QuaChart, chart: &mut RoxChart) {
    let mut sounds: HashMap<(usize, i32), u16> = HashMap::new();
    for ho in &qua.hit_objects {
        let time_us = us(ho.start_time);
        let column = ho.lane.saturating_sub(1); // Quaver lanes are 1-indexed
        let mut note = match (ho.kind, ho.hold_end()) {
            (QuaHitObjectType::Mine, _) => Note::mine(time_us, column),
            (QuaHitObjectType::Normal, Some(end)) => {
                Note::hold(time_us, us(end).saturating_sub(time_us), column)
            }
            (QuaHitObjectType::Normal, None) => Note::tap(time_us, column),
        };
        // ROX keeps one sound per note.
        if let Some(key) = ho.key_sounds.first()
            && let Some(sample) = qua.custom_audio_samples.get(key.sample.wrapping_sub(1))
        {
            let known = sounds.get(&(key.sample, key.volume)).copied();
            let index = known.or_else(|| u16::try_from(chart.hitsounds.len()).ok());
            if let (None, Some(index)) = (known, index) {
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // clamped
                let volume = key.volume.clamp(1, 100) as u8;
                chart
                    .hitsounds
                    .push(Hitsound::with_volume(sample.path.as_str(), volume));
                sounds.insert((key.sample, key.volume), index);
            }
            note.hitsound_index = index;
        }
        chart.notes.push(note);
    }
    chart.notes.sort_by_key(|note| note.time_us);
}

#[cfg(test)]
mod tests {
    use super::*;
    use rox::codec::{Decoder, Encoder};
    use rstest::rstest;

    #[rstest]
    #[case("quaver/4K.qua", 4)]
    #[case("quaver/7K.qua", 7)]
    fn test_decode_asset(#[case] asset: &str, #[case] expected_keys: u8) {
        let data = rox_test_utils::get_test_asset(asset);
        let chart = QuaDecoder::decode(&data).expect("decode failed");
        assert_eq!(chart.key_count, expected_keys);
        assert!(!chart.notes.is_empty());
        assert!(!chart.timing_points.is_empty());
    }

    #[rstest]
    fn test_roundtrip() {
        let data = rox_test_utils::get_test_asset("quaver/4K.qua");
        let chart1 = QuaDecoder::decode(&data).expect("decode failed");
        let encoded = super::super::encoder::QuaEncoder::encode(&chart1).expect("encode failed");
        let chart2 = QuaDecoder::decode(&encoded).expect("decode 2 failed");
        assert_eq!(chart1.key_count, chart2.key_count);
        assert_eq!(chart1.notes.len(), chart2.notes.len());
    }
}
