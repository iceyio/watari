#![warn(clippy::pedantic)]
#[cfg(not(feature = "std"))]
use alloc::{string::ToString, vec::Vec};

use rox::codec::Encoder;
use rox::error::RoxResult;
use rox::model::RoxChart;

use super::layout::Layout;
use super::writer::{Song, Steps, write_sm};

/// Writes one chart as a `.sm` file. See [`super::layout`] for how exact its times are.
pub struct SmEncoder;
crate::impl_format!(SmEncoder, ["sm"]);

impl Encoder for SmEncoder {
    fn encode_inner(chart: &RoxChart) -> RoxResult<Vec<u8>> {
        write_sm(&Song::of(chart), &steps(chart)?).map(Into::into)
    }
}

/// The chart as the only one of its simfile.
pub(super) fn steps(chart: &RoxChart) -> RoxResult<Steps> {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    // a float to int cast saturates
    let meter = chart.metadata.difficulty_value.unwrap_or(1.0) as u32;
    Ok(Steps {
        key_count: chart.key_count,
        layout: Layout::new(chart)?,
        difficulty: difficulty_class(chart).to_string(),
        meter,
        name: chart.metadata.difficulty_name.to_string(),
        credit: chart.metadata.creator.to_string(),
        music: None,
    })
}

/// The `Beginner`…`Edit` class of the chart's difficulty name (`Hard` when it is not one).
fn difficulty_class(chart: &RoxChart) -> &str {
    match chart.metadata.difficulty_name.as_str() {
        class @ ("Beginner" | "Easy" | "Medium" | "Hard" | "Challenge" | "Edit") => class,
        _ => "Hard",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rox::{
        codec::{Decoder, Encoder},
        model::{Note, TimingPoint},
    };
    use rstest::rstest;

    #[rstest]
    fn test_encode_basic() {
        let mut chart = rox::model::RoxChart::new(4);
        chart.metadata.title = "Test".into();
        chart.metadata.audio_file = "song.ogg".into();
        chart.timing_points.push(TimingPoint::bpm(0, 120.0));
        chart.notes.push(Note::tap(0, 0));
        chart.notes.push(Note::tap(500_000, 1));
        let encoded = SmEncoder::encode(&chart).expect("encode failed");
        let s = core::str::from_utf8(&encoded).expect("utf8");
        assert!(s.contains("#TITLE:Test;"));
        assert!(s.contains("#BPMS:"));
        assert!(s.contains("#NOTES:"));
    }

    #[rstest]
    fn test_roundtrip_4k() {
        use crate::formats::sm::decoder::SmDecoder;
        let data = rox_test_utils::get_test_asset("stepmania/4k.sm");
        let chart1 = SmDecoder::decode(&data).expect("decode 1 failed");
        let encoded = SmEncoder::encode(&chart1).expect("encode failed");
        let chart2 = SmDecoder::decode(&encoded).expect("decode 2 failed");
        assert_eq!(chart1.key_count, chart2.key_count);
        assert_eq!(chart1.notes.len(), chart2.notes.len());
    }
}
