//! SPEC §7.2 control-characteristic (FF03) command bytes and the ACK
//! protocol every write to it returns.

use crate::{TransportError, TransportErrorKind};

/// Single-byte commands written to the Control characteristic (FF03),
/// Write with Response (SPEC §7.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum ControlCommand {
    WifiOn = 0x01,
    WifiOff = 0x02,
    StartLogging = 0x03,
    StopLogging = 0x04,
    CalibrateImu = 0x05,
    OtaConfirm = 0x06,
    ConfigBegin = 0x07,
    ConfigCommit = 0x08,
    ConfigReadBegin = 0x09,
    /// Snapshots the ten newest session files into the FF06 read-back
    /// buffer, so new sessions can be spotted without WiFi (SPEC §7.2).
    FilesReadBegin = 0x0A,
    /// Powers the logger off, as a long button press does: any session is
    /// closed first, and the button wakes it (SPEC §7.2, added 2026-10-19).
    PowerOff = 0x0B,
    /// "Still here": sent every 5 s while the app uses the link, so the
    /// logger can drop a link whose app has died (SPEC §7.2 link liveness,
    /// added 2026-10-21). Older firmware rejects it; callers ignore the
    /// result.
    Keepalive = 0x0C,
}

impl ControlCommand {
    /// The single byte written to FF03 for this command.
    pub fn as_byte(self) -> u8 {
        self as u8
    }
}

/// The GATT write-response ACK code every Control write returns (SPEC
/// §7.2). `0x00` means only "accepted and dispatched" — not "completed";
/// completion is the corresponding FF04 status notify.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AckCode {
    Success,
    /// `0x03` — mutex or precondition refusal (SPEC §7.2 "Mutex").
    WriteNotPermitted,
    /// `0x80` — reserved (SPEC §7.2 `IDL0_ACK_BUSY`).
    Busy,
    /// `0x81` — reserved (SPEC §7.2 `IDL0_ACK_PRECONDITION`).
    Precondition,
    /// `0x82` — reserved (SPEC §7.2 `IDL0_ACK_NOT_IMPLEMENTED`).
    NotImplemented,
    /// A code SPEC §7.2 doesn't document — SPEC reserves the space for
    /// firmware growth; never treated as success.
    Unknown(u8),
}

impl AckCode {
    pub fn from_byte(b: u8) -> Self {
        match b {
            0x00 => AckCode::Success,
            0x03 => AckCode::WriteNotPermitted,
            0x80 => AckCode::Busy,
            0x81 => AckCode::Precondition,
            0x82 => AckCode::NotImplemented,
            other => AckCode::Unknown(other),
        }
    }

    /// `true` only for `0x00` — every other code, including `Unknown`, is a refusal.
    pub fn is_success(self) -> bool {
        matches!(self, AckCode::Success)
    }
}

/// Maps the raw ATT status of a write onto SPEC §7.2's ACK codes. `command`
/// is the Control command written, or `None` for a Config RX chunk. A
/// negative or out-of-range `status` (a platform error, not a device ACK) is
/// a refusal.
///
/// `ConfigReadBegin` answered `0x81` means the logger has no config file
/// (SPEC §7.2), so that one refusal is `TransportErrorKind::Config`; every
/// other is `Ble`. Only backends that report the device's own ACK byte
/// (Android's) can use this: `btleplug` on Windows drops it (SPEC §14a).
pub fn ack_result(command: Option<ControlCommand>, status: i32) -> Result<(), TransportError> {
    let code = u8::try_from(status).map(AckCode::from_byte).unwrap_or(AckCode::Unknown(u8::MAX));
    if code.is_success() {
        return Ok(());
    }
    if command == Some(ControlCommand::ConfigReadBegin) && code == AckCode::Precondition {
        return Err(TransportError::new(TransportErrorKind::Config, "the logger has no config file"));
    }
    let what = command.map_or_else(|| "a Config RX chunk".to_string(), |c| format!("{c:?}"));
    Err(TransportError::new(
        TransportErrorKind::Ble,
        format!("the device refused {what}: ACK {status:#04x} ({code:?})"),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ack_result_success_is_ok() {
        assert!(ack_result(Some(ControlCommand::WifiOn), 0).is_ok());
    }

    #[test]
    fn ack_result_config_read_precondition_is_no_config_file() {
        let err = ack_result(Some(ControlCommand::ConfigReadBegin), 0x81).unwrap_err();

        assert_eq!(err.kind, TransportErrorKind::Config);
    }

    #[test]
    fn ack_result_other_refusals_stay_ble() {
        // Arrange — a busy config read is transient, and 0x81 on a commit or
        // a chunk is a rejected push; neither means "no config file".
        let refusals = [
            (Some(ControlCommand::ConfigReadBegin), 0x80),
            (Some(ControlCommand::ConfigReadBegin), 0x03),
            (Some(ControlCommand::ConfigCommit), 0x81),
            (None, 0x81),
        ];

        for (command, status) in refusals {
            // Act
            let err = ack_result(command, status).unwrap_err();

            // Assert
            assert_eq!(err.kind, TransportErrorKind::Ble, "{command:?} {status:#04x}");
        }
    }

    #[test]
    fn ack_result_negative_status_is_a_refusal() {
        assert!(ack_result(Some(ControlCommand::WifiOn), -1).is_err());
    }

    #[test]
    fn control_command_as_byte_matches_spec_table_for_every_variant() {
        // Arrange
        let commands = [
            (ControlCommand::WifiOn, 0x01),
            (ControlCommand::WifiOff, 0x02),
            (ControlCommand::StartLogging, 0x03),
            (ControlCommand::StopLogging, 0x04),
            (ControlCommand::CalibrateImu, 0x05),
            (ControlCommand::OtaConfirm, 0x06),
            (ControlCommand::ConfigBegin, 0x07),
            (ControlCommand::ConfigCommit, 0x08),
            (ControlCommand::ConfigReadBegin, 0x09),
            (ControlCommand::FilesReadBegin, 0x0A),
            (ControlCommand::PowerOff, 0x0B),
            (ControlCommand::Keepalive, 0x0C),
        ];

        // Act / Assert
        for (cmd, byte) in commands {
            assert_eq!(cmd.as_byte(), byte);
        }
    }

    #[test]
    fn ack_code_from_byte_documented_codes_map_correctly() {
        // Arrange
        let codes = [
            (0x00u8, AckCode::Success),
            (0x03, AckCode::WriteNotPermitted),
            (0x80, AckCode::Busy),
            (0x81, AckCode::Precondition),
            (0x82, AckCode::NotImplemented),
        ];

        // Act / Assert
        for (byte, expected) in codes {
            assert_eq!(AckCode::from_byte(byte), expected);
        }
    }

    #[test]
    fn ack_code_from_byte_undocumented_code_is_unknown_not_success() {
        // Arrange
        let byte = 0x7f;

        // Act
        let code = AckCode::from_byte(byte);

        // Assert
        assert_eq!(code, AckCode::Unknown(0x7f));
        assert!(!code.is_success());
    }

    #[test]
    fn ack_code_is_success_true_only_for_0x00() {
        // Arrange
        let codes = [
            AckCode::Success,
            AckCode::WriteNotPermitted,
            AckCode::Busy,
            AckCode::Precondition,
            AckCode::NotImplemented,
            AckCode::Unknown(0x99),
        ];

        // Act
        let successes: Vec<bool> = codes.iter().map(|c| c.is_success()).collect();

        // Assert
        assert_eq!(successes, [true, false, false, false, false, false]);
    }
}
