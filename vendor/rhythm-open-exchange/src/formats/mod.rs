#![cfg_attr(not(feature = "std"), no_std)]
#![warn(clippy::pedantic)]

#[cfg(all(not(feature = "std"), feature = "alloc"))]
extern crate alloc;

pub mod osu;
pub mod sm;

#[cfg(feature = "std")]
pub mod qua;

pub use osu::{OsuDecodeOptions, OsuDecoder, OsuEncoder};
pub use sm::{SmDecoder, SmEncoder, SscDecoder, SscEncoder};

#[cfg(feature = "std")]
pub use qua::{QuaDecoder, QuaEncoder};
