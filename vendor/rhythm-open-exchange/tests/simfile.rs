use rox::formats::{SmDecoder, SmEncoder, SscDecoder, SscEncoder};
use rox::model::{Note, NoteType, RoxChart, TimingPoint};
use rox::{Decoder, Encoder};

fn chart(keys: u8, timing: Vec<TimingPoint>, notes: Vec<Note>) -> RoxChart {
    let mut chart = RoxChart::new(keys);
    chart.timing_points = timing;
    chart.notes = notes;
    chart
}

/// The chart written as `.ssc` and read back.
fn ssc(chart: &RoxChart) -> RoxChart {
    SscDecoder::decode(&SscEncoder::encode(chart).unwrap()).unwrap()
}

fn worst_us(a: &RoxChart, b: &RoxChart) -> i64 {
    assert_eq!(a.notes.len(), b.notes.len());
    let sorted = |chart: &RoxChart| {
        let mut notes = chart.notes.clone();
        notes.sort_by_key(|n| (n.column, n.time_us));
        notes
    };
    sorted(a)
        .iter()
        .zip(sorted(b))
        .map(|(a, b)| {
            assert_eq!(a.column, b.column);
            (a.time_us - b.time_us)
                .abs()
                .max((a.end_time_us() - b.end_time_us()).abs())
        })
        .max()
        .unwrap_or(0)
}

#[test]
fn seven_columns_are_kb7_and_an_unknown_count_is_an_error() {
    let timing = vec![TimingPoint::bpm(0, 120.0)];
    let text = SmEncoder::encode(&chart(7, timing.clone(), vec![Note::tap(0, 6)])).unwrap();
    assert!(
        String::from_utf8(text.clone())
            .unwrap()
            .contains("kb7-single:")
    );
    assert_eq!(SmDecoder::decode(&text).unwrap().key_count, 7);
    assert!(SmEncoder::encode(&chart(9, timing, vec![Note::tap(0, 8)])).is_err());
}

#[test]
fn special_characters_survive() {
    let mut chart = chart(4, vec![TimingPoint::bpm(0, 120.0)], vec![Note::tap(0, 0)]);
    chart.metadata.title = "渡り; a:b \\ http://x\n#NOTEDATA:;".into();
    let title = ssc(&chart).metadata.title;
    assert_eq!(title, "渡り; a:b \\ http://x #NOTEDATA:;");
    let sm = SmDecoder::decode(&SmEncoder::encode(&chart).unwrap()).unwrap();
    assert_eq!(sm.metadata.title, title);
}

#[test]
fn many_uneven_bpm_changes_do_not_add_up() {
    // 200 sections of an odd length: rounding each to a row without looking back would drift.
    let mut timing = Vec::new();
    let mut notes = Vec::new();
    for i in 0..200 {
        let start = i * 1_237_000;
        #[allow(clippy::cast_precision_loss)]
        let bpm = 140.0 + (i % 7) as f32 * 13.7;
        timing.push(TimingPoint::bpm(start, bpm));
        notes.push(Note::tap(start, (i % 4) as u8));
    }
    let chart = chart(4, timing, notes);
    assert!(
        worst_us(&chart, &ssc(&chart)) <= 500,
        "{}",
        worst_us(&chart, &ssc(&chart))
    );
}

#[test]
fn a_bpm_change_always_falls_on_a_beat() {
    // Otherwise every note after it gets the colour of another snap.
    let chart = chart(
        4,
        vec![
            TimingPoint::bpm(0, 120.0),
            TimingPoint::bpm(1_137_000, 150.0),
        ],
        vec![
            Note::tap(0, 0),
            Note::tap(1_137_000, 1),
            Note::tap(1_537_000, 2),
        ],
    );
    let text = String::from_utf8(SscEncoder::encode(&chart).unwrap()).unwrap();
    let bpms = text
        .split("#BPMS:")
        .nth(1)
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    for pair in bpms.split(',') {
        let beat: f64 = pair.trim().split('=').next().unwrap().parse().unwrap();
        assert!((beat - beat.round()).abs() < 1e-9, "{bpms}");
    }
    assert!(worst_us(&chart, &ssc(&chart)) <= 1);
}

#[test]
fn a_slow_bpm_gets_a_finer_grid() {
    // At 10 BPM a row lasts 125 ms.
    let chart = chart(
        4,
        vec![TimingPoint::bpm(0, 10.0)],
        vec![Note::tap(0, 0), Note::tap(1_060_000, 1)],
    );
    assert!(worst_us(&chart, &ssc(&chart)) <= 10_417);
}

#[test]
fn notes_and_tails_that_share_a_row_stay_apart() {
    let notes = vec![
        Note::hold(0, 500_000, 0),
        Note::tap(501_000, 0),
        Note::tap(502_000, 0),
        Note::hold(503_000, 1_000, 0),
        Note::mine(800_000, 1),
    ];
    let read = ssc(&chart(4, vec![TimingPoint::bpm(0, 120.0)], notes));
    let kinds: Vec<_> = read
        .notes
        .iter()
        .map(|n| (n.column, n.is_hold(), n.is_mine()))
        .collect();
    assert_eq!(
        kinds,
        [
            (0, true, false),
            (0, false, false),
            (0, false, false),
            (0, true, false),
            (1, false, true)
        ]
    );
}

#[test]
fn a_note_inside_a_hold_ends_the_hold() {
    let mut source = chart(
        4,
        vec![TimingPoint::bpm(0, 120.0)],
        vec![Note::hold(0, 2_000_000, 0), Note::tap(1_000_000, 0)],
    );
    source.key_count = 4;
    let layout = rox::formats::sm::layout::Layout::new(&source).unwrap();
    assert_eq!(layout.shortened, 1);
}

#[test]
fn scroll_velocities_are_kept() {
    let timing = vec![
        TimingPoint::bpm(0, 120.0),
        TimingPoint::sv(1_000_000, 2.0),
        TimingPoint::sv(2_000_000, 0.5),
        TimingPoint::bpm(2_000_000, 240.0),
        TimingPoint::sv(3_000_000, 1.0),
    ];
    let mut source = chart(4, timing, vec![Note::tap(0, 0), Note::tap(4_000_000, 1)]);
    source.timing_points.sort_by_key(TimingPoint::time_us);
    let read = ssc(&source);
    let svs: Vec<_> = read
        .timing_points
        .iter()
        .filter_map(|tp| tp.scroll_speed().map(|sv| (tp.time_us(), sv)))
        .collect();
    assert_eq!(svs, [(1_000_000, 2.0), (2_000_000, 0.5), (3_000_000, 1.0)]);
}

#[test]
fn a_chart_that_would_fill_the_memory_is_refused() {
    let endless = chart(
        4,
        vec![TimingPoint::bpm(0, 900.0)],
        vec![Note::tap(0, 0), Note::tap(2_147_483_647_000, 0)],
    );
    assert!(SscEncoder::encode(&endless).is_err());
}

#[test]
fn the_beat_grid_restarts_after_a_stop() {
    // Other games have no stops: without a BPM point where the song goes on, their beat lines
    // would be off for the rest of the chart.
    let text = "#OFFSET:0;#BPMS:0=120;#STOPS:2=0.3;\n#NOTES:\ndance-single:\n:\nHard:\n1:\n0:\n1000\n1000\n1000\n1000\n;\n";
    let read = SmDecoder::decode(text.as_bytes()).unwrap();
    assert_eq!(
        read.timing_points,
        [
            TimingPoint::bpm(0, 120.0),
            TimingPoint::bpm(1_300_000, 120.0)
        ]
    );
    assert_eq!(read.notes[3], Note::tap(1_800_000, 0));
}

#[test]
fn what_a_chart_loses_is_counted() {
    let text = "#BPMS:0=120;#WARPS:4=1;\n#NOTES:\ndance-single:\n:\nHard:\n1:\n0:\n1000\nL00F\n0K00\n2000\n,\n1000\n0000\n0000\n0000\n;\n";
    let file = rox::formats::sm::parser::parse(text.as_bytes()).unwrap();
    let lost = &file.charts[0].left_out;
    assert_eq!(
        (
            lost.lifts,
            lost.fakes,
            lost.keysounds,
            lost.warped,
            lost.open_holds
        ),
        (1, 1, 1, 1, 1)
    );
}

#[test]
fn a_hold_that_another_note_interrupts_is_lost() {
    // As in Etterna: an end belongs to the nearest start, and to none if a note is between them.
    let read = |rows: &str| {
        let text = format!("#BPMS:0=60;\n#NOTES:\ndance-single:\n:\nHard:\n1:\n0:\n{rows}\n;\n");
        let file = rox::formats::sm::parser::parse(text.as_bytes()).unwrap();
        let notes = SmDecoder::decode(text.as_bytes()).unwrap().notes;
        (notes, file.charts[0].left_out.open_holds)
    };
    let hold = Note::hold(1_000_000, 1_000_000, 0);
    let roll = Note::burst(1_000_000, 1_000_000, 0);
    assert_eq!(read("2000\n2000\n3000\n0000"), (vec![hold], 1));
    assert_eq!(read("2000\n4000\n3000\n0000"), (vec![roll], 1));
    let tap = Note::tap(1_000_000, 0);
    assert_eq!(read("2000\n1000\n3000\n0000"), (vec![tap.clone()], 1));
    assert_eq!(read("2000\nL000\n3000\n0000"), (vec![tap], 1));
    let mine = Note::mine(1_000_000, 0);
    assert_eq!(read("2000\nM000\n3000\n0000"), (vec![mine], 1));
    // A fake note counts too, a sound that plays by itself does not. Nor does another column.
    let other = Note::tap(3_000_000, 1);
    assert_eq!(read("2000\nF000\n3000\n0100"), (vec![other.clone()], 1));
    let whole = Note::hold(0, 2_000_000, 0);
    assert_eq!(read("2000\nK000\n3000\n0100"), (vec![whole.clone(), other], 0));
    let beside = Note::tap(1_000_000, 1);
    assert_eq!(read("2000\n0100\n3000\n0000"), (vec![whole, beside], 0));
}

#[test]
fn a_roll_stays_a_roll() {
    let read = ssc(&chart(
        4,
        vec![TimingPoint::bpm(0, 120.0)],
        vec![Note::burst(0, 500_000, 0)],
    ));
    assert_eq!(
        read.notes[0].note_type,
        NoteType::Burst {
            duration_us: 500_000
        }
    );
}

#[test]
fn a_chart_reads_its_own_music_and_name() {
    let text = "#VERSION:0.83;#TITLE:T;#SUBTITLE:S;#TITLETRANSLIT:Tr;#MUSIC:a.ogg;#BPMS:0=120;\n#NOTEDATA:;#CHARTNAME:Name;#STEPSTYPE:dance-single;#DIFFICULTY:Hard;#METER:1;#MUSIC:b.ogg;#NOTES:\n1000\n0000\n0000\n0000\n;";
    let file = rox::formats::sm::ssc_parser::parse(text.as_bytes()).unwrap();
    assert_eq!(file.metadata.subtitle, "S");
    assert_eq!(file.metadata.title_translit, "Tr");
    assert_eq!(file.charts[0].chart_name, "Name");
    let chart = rox::formats::sm::decoder::from_chart(&file, &file.charts[0]);
    assert_eq!(chart.metadata.audio_file, "b.ogg");
}
