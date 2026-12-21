//! TLS support: certificate parsing and validation (this stage), with the
//! TLS 1.3 handshake and record layer to follow.
//!
//! SECURITY STATUS: unaudited. Do not rely on it for sensitive logins.

pub mod client;
pub mod pem;
pub mod verify;
pub mod x509;
