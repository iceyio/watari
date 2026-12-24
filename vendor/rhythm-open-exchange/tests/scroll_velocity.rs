//! In osu! and in Quaver maps where BPM affects scrolling, a BPM point sets the scroll velocity back to 1.
//! ROX scroll points hold until the next one, so the readers and writers have to translate.
use rox::formats::{OsuDecoder, OsuEncoder, QuaDecoder, QuaEncoder};
use rox::model::{Note, RoxChart, TimingPoint};
use rox::{Decoder, Encoder};

fn osu(timing: &str) -> RoxChart {
    let text = format!(
        "osu file format v14\n\n[General]\nMode: 3\n\n[Difficulty]\nCircleSize:4\n\n[TimingPoints]\n{timing}\n[HitObjects]\n64,192,0,1,0,0:0:0:0:\n64,192,9000,1,0,0:0:0:0:\n"
    );
    OsuDecoder::decode(text.as_bytes()).expect("decodes")
}

fn svs(chart: &RoxChart) -> Vec<(i64, f32)> {
    chart
        .timing_points
        .iter()
        .filter_map(|tp| tp.scroll_speed().map(|sv| (tp.time_us(), sv)))
        .collect()
}

#[test]
fn an_osu_bpm_point_resets_the_scroll_velocity() {
    let chart = osu("0,500,4,1,0,100,1,0\n1000,-50,4,1,0,100,0,0\n2000,400,4,1,0,100,1,0\n");
    assert_eq!(svs(&chart), [(1_000_000, 2.0), (2_000_000, 1.0)]);
}

#[test]
fn an_inherited_point_at_the_bpm_point_wins_whatever_the_order() {
    let chart = osu(
        "0,500,4,1,0,100,1,0\n1000,-50,4,1,0,100,0,0\n2000,-200,4,1,0,100,0,0\n2000,400,4,1,0,100,1,0\n",
    );
    assert_eq!(svs(&chart), [(1_000_000, 2.0), (2_000_000, 0.5)]);
}

#[test]
fn unsorted_osu_timing_points_are_sorted() {
    let chart = osu("0,500,4,1,0,100,1,0\n2000,-200,4,1,0,100,0,0\n1000,-50,4,1,0,100,0,0\n");
    assert_eq!(svs(&chart), [(1_000_000, 2.0), (2_000_000, 0.5)]);
}

fn held_across_a_bpm_change() -> RoxChart {
    let mut chart = RoxChart::new(4);
    chart.timing_points = vec![
        TimingPoint::bpm(0, 120.0),
        TimingPoint::sv(1_000_000, 2.0),
        TimingPoint::bpm(2_000_000, 150.0),
    ];
    chart.notes = vec![Note::tap(0, 0), Note::tap(3_000_000, 1)];
    chart
}

#[test]
fn osu_output_repeats_the_scroll_velocity_after_a_bpm_change() {
    let bytes = OsuEncoder::encode(&held_across_a_bpm_change()).unwrap();
    let text = String::from_utf8(bytes.clone()).unwrap();
    assert!(
        text.contains("2000,400,4,1,0,100,1,0\n2000,-50,4,1,0,100,0,0\n"),
        "{text}"
    );
    assert_eq!(
        svs(&OsuDecoder::decode(&bytes).unwrap()),
        [(1_000_000, 2.0), (2_000_000, 2.0)]
    );
}

#[test]
fn qua_output_lets_bpm_affect_scrolling_and_repeats_the_velocity() {
    let bytes = QuaEncoder::encode(&held_across_a_bpm_change()).unwrap();
    let text = String::from_utf8(bytes.clone()).unwrap();
    assert!(
        !text.contains("BPMDoesNotAffectScrollVelocity: true"),
        "{text}"
    );
    assert_eq!(
        svs(&QuaDecoder::decode(&bytes).unwrap()),
        [(1_000_000, 2.0), (2_000_000, 2.0)]
    );
}

#[test]
fn a_normalised_qua_is_divided_by_its_bpm() {
    // 120 BPM lasts longest, so it is the base: at 240 BPM a normalised velocity of 1 is half the BPM's own speed.
    let text = "Mode: Keys4\nBPMDoesNotAffectScrollVelocity: true\nInitialScrollVelocity: 0.5\nTimingPoints:\n- StartTime: 0\n  Bpm: 120\n- StartTime: 8000\n  Bpm: 240\nSliderVelocities:\n- StartTime: 1000\n  Multiplier: 1\nHitObjects:\n- StartTime: 0\n  Lane: 1\n- StartTime: 9000\n  Lane: 1\n";
    let chart = QuaDecoder::decode(text.as_bytes()).unwrap();
    assert_eq!(svs(&chart), [(0, 0.5), (1_000_000, 1.0), (8_000_000, 0.5)]);
}

#[test]
fn the_initial_velocity_only_counts_in_a_normalised_qua() {
    let text = "Mode: Keys4\nInitialScrollVelocity: 0.5\nTimingPoints:\n- StartTime: 0\n  Bpm: 120\nHitObjects:\n- StartTime: 0\n  Lane: 1\n";
    assert!(svs(&QuaDecoder::decode(text.as_bytes()).unwrap()).is_empty());
}

#[test]
fn osu_output_keeps_scroll_velocities_osu_can_read() {
    let mut chart = held_across_a_bpm_change();
    chart.timing_points = vec![
        TimingPoint::bpm(0, 120.0),
        TimingPoint::sv(1_000_000, 0.0),
        TimingPoint::sv(2_000_000, -3.0),
        TimingPoint::sv(3_000_000, 500.0),
    ];
    let bytes = OsuEncoder::encode(&chart).unwrap();
    let read = svs(&OsuDecoder::decode(&bytes).unwrap());
    assert_eq!(
        read,
        [(1_000_000, 0.01), (2_000_000, 0.01), (3_000_000, 10.0)]
    );
}
