//! Maps of osu!mania, Quaver, Etterna and Malody, read into one model and written from it.
//!
//! [`Converter`] is what JavaScript sees: it keeps the maps it has read and answers in JSON.
mod malody;
mod model;
mod read;
mod samples;
mod write;

pub use model::{Game, Map, Summary};
pub use read::{ReadResult, read};
pub use write::{Request, SoundMode, SvMode, WriteResult, Written, write};

use wasm_bindgen::prelude::wasm_bindgen;

#[wasm_bindgen]
#[derive(Default)]
pub struct Converter {
    maps: Vec<Map>,
}

#[derive(serde::Serialize)]
struct Read {
    charts: Vec<Entry>,
    skipped: Vec<read::Skipped>,
}

#[derive(serde::Serialize)]
struct Entry {
    id: usize,
    #[serde(flatten)]
    summary: Summary,
}

fn json(value: &impl serde::Serialize) -> String {
    // Plain structs of text and numbers always serialise.
    serde_json::to_string(value).expect("serialises")
}

#[wasm_bindgen]
impl Converter {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Reads one map file (its kind is that of its extension) and remembers its charts.
    pub fn read(&mut self, name: &str, data: &[u8]) -> String {
        let result = read(name, data);
        let mut charts = Vec::new();
        for map in result.maps {
            charts.push(Entry {
                id: self.maps.len(),
                summary: map.summary(),
            });
            self.maps.push(map);
        }
        json(&Read {
            charts,
            skipped: result.skipped,
        })
    }

    /// The notes of a chart to draw: start (ms), end (ms), column and kind (0 tap, 1 hold,
    /// 2 roll, 3 mine), one after the other, sorted by start.
    pub fn notes(&self, id: usize) -> Vec<i32> {
        self.maps.get(id).map_or_default(Map::drawable)
    }

    /// Writes charts of one song for a game. `request` is a [`Request`] in JSON.
    pub fn write(&self, request: &str) -> String {
        let result = serde_json::from_str::<Request>(request)
            .map_err(|error| error.to_string())
            .and_then(|request| write(&self.maps, &request));
        match result {
            Ok(result) => json(&result),
            Err(error) => json(&serde_json::json!({ "error": error })),
        }
    }
}
