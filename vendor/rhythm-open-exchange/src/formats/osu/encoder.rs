#![warn(clippy::pedantic)]
#[cfg(not(feature = "std"))]
use alloc::{
    format,
    string::{String, ToString},
    vec::Vec,
};

use core::fmt::Write;
use rox::codec::Encoder;
use rox::codec::scroll::to_resetting;
use rox::error::RoxResult;
use rox::model::{NoteType, RoxChart, TimingPoint};

use super::types::{
    OsuBeatmap, OsuDifficulty, OsuGeneral, OsuHitObject, OsuMetadata, OsuTimingPoint,
};

/// Encoder for osu!mania beatmaps.
///
/// osu! has no mines and no rolls: mines are left out and rolls are written as holds. Call
/// [`RoxChart::remove_unsupported_notes`] first to be told about them.
pub struct OsuEncoder;
crate::impl_format!(OsuEncoder, ["osu"]);

impl Encoder for OsuEncoder {
    fn encode_inner(chart: &RoxChart) -> RoxResult<Vec<u8>> {
        Ok(write_beatmap(&to_beatmap(chart)).into_bytes())
    }
}

/// The text of a `.osu` file. Line breaks inside values become spaces.
#[must_use]
pub fn write_beatmap(beatmap: &OsuBeatmap) -> String {
    let mut out = String::from("osu file format v14\n\n");
    write_general(&mut out, &beatmap.general);
    write_editor(&mut out);
    write_metadata(&mut out, &beatmap.metadata);
    write_difficulty(&mut out, &beatmap.difficulty);
    write_events(&mut out, beatmap.background.as_deref());
    write_timing_points(&mut out, &beatmap.timing_points);
    write_hit_objects(&mut out, &beatmap.hit_objects);
    out
}

/// The beatmap a ROX chart is written as.
#[must_use]
pub fn to_beatmap(chart: &RoxChart) -> OsuBeatmap {
    let meta = &chart.metadata;
    let id = |id: Option<u64>| id.and_then(|id| i32::try_from(id).ok());
    OsuBeatmap {
        format_version: 14,
        general: OsuGeneral {
            audio_filename: meta.audio_file.to_string(),
            audio_lead_in: 0,
            preview_time: ms(meta.preview_time_us),
            mode: 3,
        },
        metadata: OsuMetadata {
            title: meta.title.to_string(),
            title_unicode: Some(meta.title.to_string()),
            artist: meta.artist.to_string(),
            artist_unicode: Some(meta.artist.to_string()),
            creator: meta.creator.to_string(),
            version: meta.difficulty_name.to_string(),
            source: meta.source.as_ref().map(ToString::to_string),
            tags: meta.tags.iter().map(ToString::to_string).collect(),
            beatmap_id: id(meta.chart_id),
            beatmap_set_id: id(meta.chartset_id),
        },
        difficulty: OsuDifficulty {
            circle_size: f32::from(chart.key_count),
            overall_difficulty: meta.difficulty_value.unwrap_or(8.0),
            hp_drain_rate: 8.0,
        },
        background: meta.background_file.as_ref().map(ToString::to_string),
        timing_points: to_resetting(chart.timing_points.clone())
            .iter()
            .map(timing_point)
            .collect(),
        hit_objects: chart
            .notes
            .iter()
            .filter(|note| !note.is_mine())
            .map(|note| hit_object(chart, note))
            .collect(),
    }
}

/// Microseconds to the nearest millisecond (osu! reads whole ones).
fn ms(us: i64) -> i32 {
    let ms = (us.saturating_add(500)).div_euclid(1000);
    #[allow(clippy::cast_possible_truncation)] // clamped
    {
        ms.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
    }
}

fn timing_point(tp: &TimingPoint) -> OsuTimingPoint {
    let (beat_length, meter, uninherited) = match tp {
        // osu! allows 0.01 to 10.
        TimingPoint::Sv { scroll_speed, .. } => (
            -100.0 / f64::from(*scroll_speed).clamp(0.01, 10.0),
            4,
            false,
        ),
        TimingPoint::Bpm { bpm, signature, .. } => (60_000.0 / f64::from(*bpm), *signature, true),
    };
    OsuTimingPoint {
        #[allow(clippy::cast_precision_loss)] // µs of any realistic chart are exact in f64
        time: tp.time_us() as f64 / 1000.0,
        beat_length,
        meter,
        sample_set: 1,
        sample_index: 0,
        volume: 100,
        uninherited,
        effects: 0,
    }
}

fn hit_object(chart: &RoxChart, note: &rox::model::Note) -> OsuHitObject {
    let sound = note
        .hitsound_index
        .and_then(|index| chart.hitsounds.get(usize::from(index)));
    let sample = sound.map_or_else(
        || "0:0:0:0:".to_string(),
        |sound| format!("0:0:0:{}:{}", sound.volume.unwrap_or(0), sound.file),
    );
    let time = ms(note.time_us);
    let end_time = match note.note_type {
        NoteType::Hold { .. } | NoteType::Burst { .. } => {
            Some(ms(note.time_us.saturating_add(note.duration_us())).max(time.saturating_add(1)))
        }
        NoteType::Tap | NoteType::Mine => None,
    };
    OsuHitObject {
        x: column_to_x(note.column, chart.key_count),
        y: 192,
        time,
        object_type: if end_time.is_some() { 128 } else { 1 },
        hit_sound: 0,
        end_time,
        extras: match end_time {
            Some(end) => format!("{end}:{sample}").into(),
            None => sample.into(),
        },
    }
}

/// Convert column index to X position for osu!mania.
#[must_use]
pub fn column_to_x(column: u8, key_count: u8) -> i32 {
    let col = i32::from(column);
    let k = i32::from(key_count);
    (2 * col + 1) * 256 / k
}

/// A value on one line.
fn line(value: &str) -> String {
    value.replace(['\r', '\n'], " ")
}

fn write_general(out: &mut String, general: &OsuGeneral) {
    out.push_str("[General]\n");
    let _ = writeln!(out, "AudioFilename: {}", line(&general.audio_filename));
    let _ = writeln!(out, "AudioLeadIn: {}", general.audio_lead_in);
    let _ = writeln!(out, "PreviewTime: {}", general.preview_time);
    out.push_str("Countdown: 0\nSampleSet: Normal\nStackLeniency: 0.7\nMode: 3\n");
    out.push_str("LetterboxInBreaks: 0\nSpecialStyle: 0\nWidescreenStoryboard: 0\n\n");
}

fn write_editor(out: &mut String) {
    out.push_str("[Editor]\nDistanceSpacing: 1\nBeatDivisor: 4\nGridSize: 4\nTimelineZoom: 1\n\n");
}

fn write_metadata(out: &mut String, meta: &OsuMetadata) {
    out.push_str("[Metadata]\n");
    let title_unicode = meta.title_unicode.as_ref().unwrap_or(&meta.title);
    let artist_unicode = meta.artist_unicode.as_ref().unwrap_or(&meta.artist);
    for (key, value) in [
        ("Title", &meta.title),
        ("TitleUnicode", title_unicode),
        ("Artist", &meta.artist),
        ("ArtistUnicode", artist_unicode),
        ("Creator", &meta.creator),
        ("Version", &meta.version),
        ("Source", meta.source.as_ref().unwrap_or(&String::new())),
        ("Tags", &meta.tags.join(" ")),
    ] {
        let _ = writeln!(out, "{key}:{}", line(value));
    }
    let _ = writeln!(out, "BeatmapID:{}", meta.beatmap_id.unwrap_or(0));
    let _ = writeln!(out, "BeatmapSetID:{}\n", meta.beatmap_set_id.unwrap_or(-1));
}

fn write_difficulty(out: &mut String, difficulty: &OsuDifficulty) {
    let _ = writeln!(
        out,
        "[Difficulty]\nHPDrainRate:{}",
        difficulty.hp_drain_rate
    );
    let _ = writeln!(out, "CircleSize:{}", difficulty.circle_size);
    let _ = writeln!(out, "OverallDifficulty:{}", difficulty.overall_difficulty);
    out.push_str("ApproachRate:5\nSliderMultiplier:1.4\nSliderTickRate:1\n\n");
}

fn write_events(out: &mut String, background: Option<&str>) {
    out.push_str("[Events]\n//Background and Video events\n");
    if let Some(bg) = background {
        let _ = writeln!(out, "0,0,\"{}\",0,0", line(&bg.replace('"', "")));
    }
    out.push_str("//Break Periods\n//Storyboard Layer 0 (Background)\n\n");
}

fn write_timing_points(out: &mut String, points: &[OsuTimingPoint]) {
    out.push_str("[TimingPoints]\n");
    for tp in points {
        let _ = writeln!(
            out,
            "{},{},{},{},{},{},{},{}",
            tp.time,
            tp.beat_length,
            tp.meter,
            tp.sample_set,
            tp.sample_index,
            tp.volume,
            u8::from(tp.uninherited),
            tp.effects
        );
    }
    out.push_str("\n\n");
}

fn write_hit_objects(out: &mut String, objects: &[OsuHitObject]) {
    out.push_str("[HitObjects]\n");
    for ho in objects {
        let _ = writeln!(
            out,
            "{},{},{},{},{},{}",
            ho.x,
            ho.y,
            ho.time,
            ho.object_type,
            ho.hit_sound,
            line(&ho.extras)
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rox::{
        codec::Encoder,
        model::{Note, TimingPoint},
    };
    use rstest::rstest;

    #[rstest]
    #[case(4, &[64, 192, 320, 448])]
    #[case(7, &[36, 109, 182, 256, 329, 402, 475])]
    fn test_column_to_x(#[case] key_count: u8, #[case] expected: &[i32]) {
        for (col, &x) in expected.iter().enumerate() {
            assert_eq!(column_to_x(u8::try_from(col).unwrap(), key_count), x);
        }
    }

    #[rstest]
    fn test_encode_produces_valid_osu() {
        let mut chart = rox::model::RoxChart::new(4);
        chart.metadata.title = "Test".into();
        chart.metadata.audio_file = "audio.mp3".into();
        chart.timing_points.push(TimingPoint::bpm(0, 180.0));
        chart.notes.push(Note::tap(1_000_000, 0));
        let encoded = OsuEncoder::encode(&chart).expect("encode failed");
        let s = core::str::from_utf8(&encoded).expect("utf8");
        assert!(s.contains("osu file format v14"));
        assert!(s.contains("Mode: 3"));
        assert!(s.contains("CircleSize:4"));
    }
}
