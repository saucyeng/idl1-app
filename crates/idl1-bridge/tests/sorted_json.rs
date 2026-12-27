//! JSON that names or identifies something has the same bytes in the app as on the command line. Tested
//! here because only the app's build has serde_json's `preserve_order`.

use idl_library::derived::canonical_config_json;
use idl_rs::store::session_json::empty_session_json;
use idl_rs::synth::{generate, SynthConfig};
use idl_rs::workbook::v3::set_eval::laps_identity;

#[test]
fn canonical_config_json_keys_out_of_order_are_sorted() {
    // Arrange
    let config = serde_json::json!({ "z": 1, "a": { "y": 2, "b": 3 } });

    // Act
    let bytes = canonical_config_json(&config).unwrap();

    // Assert
    assert_eq!(String::from_utf8(bytes).unwrap(), r#"{"a":{"b":3,"y":2},"z":1}"#);
}

#[test]
fn laps_identity_any_session_has_its_keys_sorted() {
    // Arrange
    let doc = empty_session_json("s1");

    // Act
    let identity = laps_identity(Some(&doc));

    // Assert
    assert!(identity.starts_with(r#"{"lap_detector_version":"#), "{identity}");
}

#[test]
fn generate_the_fixture_ride_has_the_committed_bytes() {
    // Arrange
    let committed = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../rust/core/tests/fixtures/synth-3lap.idl0")).unwrap();

    // Act
    let out = generate(&SynthConfig::fixture()).unwrap();

    // Assert
    assert!(out.log == committed, "the synthetic ride's bytes changed");
}
