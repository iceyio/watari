#[cfg(not(feature = "std"))]
use alloc::vec::Vec;

use crate::error::RoxResult;
use crate::model::RoxChart;

/// Implemented by format structs. Use [`crate::impl_format!`] to avoid boilerplate.
pub trait Format {
    const EXTENSIONS: &'static [&'static str];
}

/// Encode a `RoxChart` to bytes. Implement `encode_inner` — do not override `encode`.
pub trait Encoder {
    /// # Errors
    /// Returns an error if encoding fails.
    fn encode_inner(chart: &RoxChart) -> RoxResult<Vec<u8>>;

    /// # Errors
    /// Returns an error if validation or encoding fails.
    fn encode(chart: &RoxChart) -> RoxResult<Vec<u8>> {
        chart.validate()?;
        Self::encode_inner(chart)
    }
}

/// Decode bytes to a `RoxChart`. Implement `decode_inner` — do not override `decode`.
pub trait Decoder {
    /// # Errors
    /// Returns an error if decoding fails.
    fn decode_inner(data: &[u8]) -> RoxResult<RoxChart>;

    /// # Errors
    /// Returns an error if decoding or validation fails.
    fn decode(data: &[u8]) -> RoxResult<RoxChart> {
        let chart = Self::decode_inner(data)?;
        chart.validate()?;
        Ok(chart)
    }
}
