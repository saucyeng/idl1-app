//! Drivetrain simulator commands (C3 §3.15,
//! `docs/specs/drivetrain-sim.md`): thin glue over `idl_rs::sim`
//! and the bike file's `linkage` and `drivetrain` sections.
//!
//! The Simulate tab works on the bike's photo, in pixels. Every pixel ↔
//! metre conversion happens here, from the two axle centres clicked on the
//! photo and the wheelbase (`PhotoFrame`), so the metres the bike file keeps
//! are never computed in JavaScript. A dynamic run comes back as raw bytes
//! (`IDLM` v1, a sim result: [`encode_run`], [`crate::sim_result_wire`]).

use std::collections::BTreeMap;
use std::path::Path;

use idl_library::bikelog;
use idl_library::simulate::{suspension, Suspension};
use idl_rs::calibration::drivetrain::{Body, ChainSide, ContactSurface, Derailleur, Drivetrain, DrivetrainPhoto, Roller, Span, SurfaceSide, CHAIN_PITCH_M};
use idl_rs::calibration::linkage::{Linkage, LinkagePoints, PhotoFrame, P2};
use idl_rs::sim::bike::SimBike;
use idl_rs::sim::dynamics::DynResult;
use idl_rs::sim::excite::BumpTrain;
use idl_rs::sim::model::{BumpRide, BumpRun, Kinematics, Model, DEFAULT_COG_HEIGHT_M};
use idl_rs::sim::path::chain_path;
use idl_rs::sim::{SimError, SimErrorKind};
use idl_rs::time::now_ms;

use crate::commands::device::Progress;
use crate::error::{IpcError, IpcErrorKind};
use crate::sim_result_wire::{encode_sim_result, SimResult, Track, TrackKind};
use crate::state::DataDir;

impl From<SimError> for IpcError {
    fn from(e: SimError) -> Self {
        let kind = match e.kind {
            SimErrorKind::Linkage | SimErrorKind::Drivetrain | SimErrorKind::NoPath | SimErrorKind::Excitation => IpcErrorKind::InvalidArgument,
        };
        IpcError::new(kind, e.message)
    }
}

/// The linkage points, in the order the tab asks for them. `shock_*` are optional.
pub const LINKAGE_POINTS: [&str; 9] = ["rear_axle", "front_axle", "main_pivot", "horst", "ss_rocker", "rocker_frame", "shock_frame", "shock_rocker", "imu0"];
/// The drivetrain points, in the order the tab asks for them.
pub const DRIVETRAIN_POINTS: [&str; 4] = ["bb", "cage_pivot", "upper_jockey", "lower_jockey"];

/// A roller as the tab edits it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct RollerPx {
    /// Name.
    pub name: String,
    /// The body it is on.
    pub body: Body,
    /// Centre, photo pixels.
    pub centre_px: P2,
    /// Teeth; null for a smooth roller.
    pub teeth: Option<u32>,
    /// A smooth roller's radius, mm.
    pub radius_mm: f64,
    /// The span it guides.
    pub span: Span,
    /// The side of it the chain runs on.
    pub side: ChainSide,
    /// Inertia, kg·m².
    pub inertia_kgm2: f64,
    /// Fitted.
    pub enabled: bool,
    /// An idler the chain is threaded round (always on that side of it), not a
    /// guide that acts only when the chain reaches it. Absent: a guide.
    #[serde(default)]
    pub threaded: bool,
}

/// A contact surface as the tab edits it.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct SurfacePx {
    /// Name.
    pub name: String,
    /// The body it is on.
    pub body: Body,
    /// Points along it, photo pixels.
    pub polyline_px: Vec<P2>,
    /// The side the chain stays on.
    pub side: SurfaceSide,
}

/// The drivetrain's numbers (everything but its points).
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct DrivetrainParams {
    /// Chainring teeth.
    pub chainring_teeth: u32,
    /// Cassette teeth, smallest first.
    pub cassette_teeth: Vec<u32>,
    /// Chain links.
    pub chain_links: u32,
    /// Take the chain's length from the photo (the loop round the clicked
    /// points in the photo's gear, the cage as drawn), to the nearest even
    /// link count, instead of `chain_links`. Not saved: on unless turned off.
    #[serde(default = "yes")]
    pub chain_from_photo: bool,
    /// Chain mass, kg.
    pub chain_mass_kg: f64,
    /// Upper and lower jockey teeth.
    pub jockey_teeth: [u32; 2],
    /// The spring's force at the lower jockey's centre, pulled along the
    /// chain (square to the cage), vs cage angle forward from drawn:
    /// `[[deg, N], …]`. What the cage pushes back with as it is let return.
    pub spring_force_n: Vec<[f64; 2]>,
    /// The force to pull the cage forward at the drawn angle, the same way, N:
    /// the spring plus the clutch.
    pub pull_force_n: f64,
    /// How far the lower jockey moves forward along the chain before the
    /// clutch takes hold, mm.
    pub clutch_free_play_mm: f64,
    /// Cage bearing friction, N·m.
    pub bearing_torque_nm: f64,
    /// Cage inertia about its pivot, kg·m².
    pub cage_inertia_kgm2: f64,
    /// Cage mass, kg.
    pub cage_mass_kg: f64,
    /// Each jockey's inertia, kg·m².
    pub jockey_inertia_kgm2: f64,
    /// The gear the photo was taken in (0 = smallest cog).
    pub photo_gear: usize,
    /// How far the parallelogram drops the cage pivot toward the axle as it
    /// shifts, as a fraction of the change in cog radius: 0 for a horizontal
    /// parallelogram (SRAM Eagle), 1 for a slant one. Absent: 0.
    #[serde(default)]
    pub slant: f64,
    /// Cassette and freehub inertia, kg·m².
    pub cassette_inertia_kgm2: f64,
    /// Freehub engagement, degrees.
    pub freehub_engagement_deg: f64,
    /// Freehub drag, N·m.
    pub freehub_drag_nm: f64,
    /// Rear wheel rolling radius, m.
    pub wheel_radius_m: f64,
    /// Height of the rider and bike's centre of mass above the ground, m,
    /// for anti-squat. Not saved: a placeholder until the mass table.
    #[serde(default = "default_cog_height_m")]
    pub cog_height_m: f64,
    /// Crank length, m.
    pub crank_length_m: f64,
}

/// The whole setup in photo pixels: what the tab edits and saves.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct SetupPx {
    /// The photo beside the bike file, if one was added.
    pub photo_file: Option<String>,
    /// Wheelbase, m (scales the photo).
    pub wheelbase_m: f64,
    /// Rear wheel travel, m.
    pub rear_travel_m: f64,
    /// Points by name ([`LINKAGE_POINTS`], [`DRIVETRAIN_POINTS`]), photo pixels.
    pub points: BTreeMap<String, P2>,
    /// Rollers.
    pub rollers: Vec<RollerPx>,
    /// Contact surfaces.
    pub surfaces: Vec<SurfacePx>,
    /// The drivetrain's numbers.
    pub params: DrivetrainParams,
}

/// `get_sim_setup`'s return.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct SimSetupView {
    /// The bike.
    pub bike_id: String,
    /// Whether the bike file has a linkage (else the points are a GT Force-shaped start).
    pub has_linkage: bool,
    /// Whether the bike file has a drivetrain (else typical numbers).
    pub has_drivetrain: bool,
    /// The photo's frame: stored, or the one asked for. Null until the axles are clicked.
    pub frame: Option<PhotoFrame>,
    /// The setup in pixels, when there is a frame.
    pub setup: Option<SetupPx>,
    /// The setup's numbers when there is no frame yet (wheelbase, travel, params).
    pub params: DrivetrainParams,
    /// Wheelbase, m.
    pub wheelbase_m: f64,
    /// Rear travel, m.
    pub rear_travel_m: f64,
    /// The photo's file name, if any.
    pub photo_file: Option<String>,
}

fn yes() -> bool {
    true
}

fn default_cog_height_m() -> f64 {
    DEFAULT_COG_HEIGHT_M
}

/// The shortest cage (pivot to lower jockey) the forces convert on, m.
const MIN_CAGE_ARM_M: f64 = 0.01;

fn params_of(d: &Drivetrain) -> DrivetrainParams {
    let r = &d.derailleur;
    let arm = r.lower_jockey_arm_m().max(MIN_CAGE_ARM_M);
    DrivetrainParams {
        chainring_teeth: d.chainring_teeth,
        cassette_teeth: d.cassette_teeth.clone(),
        chain_links: d.chain_links,
        chain_from_photo: true,
        chain_mass_kg: d.chain_mass_kg,
        jockey_teeth: r.jockey_teeth,
        spring_force_n: r.spring_torque_nm.iter().map(|&[deg, nm]| [deg, nm / arm]).collect(),
        pull_force_n: (r.spring_torque(0.0) + r.clutch_torque_nm) / arm,
        clutch_free_play_mm: r.clutch_free_play_deg.to_radians() * arm * 1000.0,
        bearing_torque_nm: r.bearing_torque_nm,
        cage_inertia_kgm2: r.cage_inertia_kgm2,
        cage_mass_kg: r.cage_mass_kg,
        jockey_inertia_kgm2: r.jockey_inertia_kgm2,
        photo_gear: r.photo_gear,
        slant: r.slant,
        cassette_inertia_kgm2: d.cassette_inertia_kgm2,
        freehub_engagement_deg: d.freehub_engagement_deg,
        freehub_drag_nm: d.freehub_drag_nm,
        wheel_radius_m: d.wheel_radius_m,
        crank_length_m: d.crank_length_m,
        cog_height_m: DEFAULT_COG_HEIGHT_M,
    }
}

/// A GT Force-shaped linkage scaled to `wheelbase_m`: where the points
/// start before they are dragged onto the photo.
fn starter_linkage(wheelbase_m: f64, travel_m: f64) -> Linkage {
    let k = wheelbase_m / 1.28;
    let s = |p: P2| [p[0] * k, p[1] * k];
    Linkage {
        updated_at_ms: 0,
        points_m: LinkagePoints {
            front_axle: [wheelbase_m, 0.0],
            rear_axle: [0.0, 0.0],
            main_pivot: s([0.43717, 0.08031]),
            horst: s([0.07805, -0.01296]),
            ss_rocker: s([0.37094, 0.18068]),
            rocker_frame: s([0.48793, 0.19457]),
            shock_frame: Some(s([0.52277, 0.04682])),
            shock_rocker: Some(s([0.55827, 0.25971])),
            imu0: s([0.47677, 0.36738]),
            fork_pod: None,
            rear_pod: None,
            centre_of_mass: None,
        },
        wheelbase_m,
        rear_travel_m: travel_m,
        front_travel_m: None,
        shock_eye_to_eye_m: None,
        source_image: None,
    }
}

/// The setup in pixels for `frame`.
fn to_px(linkage: &Linkage, d: &Drivetrain, frame: &PhotoFrame, photo_file: Option<String>) -> SetupPx {
    let px = |m: P2| frame.to_px(m);
    let p = &linkage.points_m;
    let mut points = BTreeMap::new();
    for (k, v) in [
        ("rear_axle", Some(p.rear_axle)),
        ("front_axle", Some(p.front_axle)),
        ("main_pivot", Some(p.main_pivot)),
        ("horst", Some(p.horst)),
        ("ss_rocker", Some(p.ss_rocker)),
        ("rocker_frame", Some(p.rocker_frame)),
        ("shock_frame", p.shock_frame),
        ("shock_rocker", p.shock_rocker),
        ("imu0", Some(p.imu0)),
        ("centre_of_mass", p.centre_of_mass),
        ("bb", Some(d.bb_m)),
        ("cage_pivot", Some(d.derailleur.cage_pivot_m)),
        ("upper_jockey", Some(d.derailleur.upper_jockey_m)),
        ("lower_jockey", Some(d.derailleur.lower_jockey_m)),
    ] {
        if let Some(v) = v {
            points.insert(k.to_string(), px(v));
        }
    }
    // the clicked axles are the frame; keep them exactly
    points.insert("rear_axle".into(), frame.rear_axle_px);
    points.insert("front_axle".into(), frame.front_axle_px);
    SetupPx {
        photo_file,
        wheelbase_m: frame.wheelbase_m,
        rear_travel_m: linkage.rear_travel_m,
        points,
        rollers: d
            .rollers
            .iter()
            .map(|r| RollerPx {
                name: r.name.clone(),
                body: r.body,
                centre_px: px(r.centre_m),
                teeth: r.teeth,
                radius_mm: r.radius_m * 1000.0,
                span: r.span,
                side: r.side,
                inertia_kgm2: r.inertia_kgm2,
                enabled: r.enabled,
                threaded: r.threaded,
            })
            .collect(),
        surfaces: d.contacts.iter().map(|s| SurfacePx { name: s.name.clone(), body: s.body, polyline_px: s.polyline_m.iter().map(|&q| px(q)).collect(), side: s.side }).collect(),
        params: params_of(d),
    }
}

/// The setup in metres: the linkage and the drivetrain. `base` supplies
/// what the tab doesn't edit (fork travel, the shock's length).
pub fn from_px(setup: &SetupPx, base: Option<&Linkage>, now: i64) -> Result<(Linkage, Drivetrain), IpcError> {
    let bad = |m: String| IpcError::new(IpcErrorKind::InvalidArgument, m);
    let pt = |k: &str| setup.points.get(k).copied().ok_or_else(|| bad(format!("the {} isn't placed on the photo", k.replace('_', " "))));
    let frame = PhotoFrame { rear_axle_px: pt("rear_axle")?, front_axle_px: pt("front_axle")?, wheelbase_m: setup.wheelbase_m };
    if !(setup.wheelbase_m > 0.3) || frame.px_per_m() < 1.0 {
        return Err(bad("place both axles and give the wheelbase".into()));
    }
    if !(setup.rear_travel_m > 0.0) {
        return Err(bad("give the rear travel".into()));
    }
    let m = |k: &str| pt(k).map(|p| frame.to_bike(p));
    let opt = |k: &str| setup.points.get(k).map(|&p| frame.to_bike(p));
    let points_m = LinkagePoints {
        front_axle: m("front_axle")?,
        rear_axle: [0.0, 0.0],
        main_pivot: m("main_pivot")?,
        horst: m("horst")?,
        ss_rocker: m("ss_rocker")?,
        rocker_frame: m("rocker_frame")?,
        shock_frame: opt("shock_frame"),
        shock_rocker: opt("shock_rocker"),
        imu0: m("imu0")?,
        fork_pod: base.and_then(|b| b.points_m.fork_pod),
        rear_pod: base.and_then(|b| b.points_m.rear_pod),
        centre_of_mass: opt("centre_of_mass"),
    };
    let linkage = Linkage {
        updated_at_ms: now,
        points_m,
        wheelbase_m: setup.wheelbase_m,
        rear_travel_m: setup.rear_travel_m,
        front_travel_m: base.and_then(|b| b.front_travel_m),
        shock_eye_to_eye_m: base.and_then(|b| b.shock_eye_to_eye_m),
        source_image: setup.photo_file.clone().or_else(|| base.and_then(|b| b.source_image.clone())),
    };
    let p = &setup.params;
    if p.cassette_teeth.is_empty() {
        return Err(bad("the cassette needs at least one cog".into()));
    }
    let (pivot, lower) = (m("cage_pivot")?, m("lower_jockey")?);
    let arm = ((lower[0] - pivot[0]).powi(2) + (lower[1] - pivot[1]).powi(2)).sqrt();
    if arm < MIN_CAGE_ARM_M {
        return Err(bad("the lower jockey is on the cage pivot: drag it to the jockey's centre".into()));
    }
    let mut derailleur = Derailleur {
        cage_pivot_m: pivot,
        upper_jockey_m: m("upper_jockey")?,
        lower_jockey_m: lower,
        jockey_teeth: p.jockey_teeth,
        spring_torque_nm: p.spring_force_n.iter().map(|&[deg, n]| [deg, n * arm]).collect(),
        clutch_torque_nm: 0.0,
        clutch_free_play_deg: (p.clutch_free_play_mm.max(0.0) / 1000.0 / arm).to_degrees(),
        bearing_torque_nm: p.bearing_torque_nm,
        cage_inertia_kgm2: p.cage_inertia_kgm2,
        jockey_inertia_kgm2: p.jockey_inertia_kgm2,
        cage_mass_kg: p.cage_mass_kg,
        photo_gear: p.photo_gear.min(p.cassette_teeth.len() - 1),
        slant: p.slant.clamp(0.0, 1.0),
    };
    // the pull is the spring and the clutch together
    derailleur.clutch_torque_nm = (p.pull_force_n * arm - derailleur.spring_torque(0.0)).max(0.0);
    let drivetrain = Drivetrain {
        updated_at_ms: now,
        bb_m: m("bb")?,
        chainring_teeth: p.chainring_teeth,
        cassette_teeth: p.cassette_teeth.clone(),
        chain_links: p.chain_links,
        chain_mass_kg: p.chain_mass_kg,
        derailleur,
        rollers: setup
            .rollers
            .iter()
            .map(|r| Roller {
                name: r.name.clone(),
                body: r.body,
                centre_m: frame.to_bike(r.centre_px),
                teeth: r.teeth,
                radius_m: r.radius_mm / 1000.0,
                span: r.span,
                side: r.side,
                inertia_kgm2: r.inertia_kgm2,
                enabled: r.enabled,
                threaded: r.threaded,
            })
            .collect(),
        contacts: setup.surfaces.iter().map(|s| ContactSurface { name: s.name.clone(), body: s.body, polyline_m: s.polyline_px.iter().map(|&q| frame.to_bike(q)).collect(), side: s.side }).collect(),
        cassette_inertia_kgm2: p.cassette_inertia_kgm2,
        freehub_engagement_deg: p.freehub_engagement_deg,
        freehub_drag_nm: p.freehub_drag_nm,
        wheel_radius_m: p.wheel_radius_m,
        crank_length_m: p.crank_length_m,
        photo: setup.photo_file.clone().map(|file| DrivetrainPhoto { file, frame }),
    };
    Ok((linkage, drivetrain))
}

/// [`from_px`], with the chain's length taken from the photo when the
/// params say so, and the photo's implied length in links (fractional),
/// when the chain can be drawn round the points as photographed.
pub fn resolve(setup: &SetupPx, base: Option<&Linkage>, now: i64) -> Result<(Linkage, Drivetrain, Option<f64>), IpcError> {
    let (linkage, mut drivetrain) = from_px(setup, base, now)?;
    let photo_links = {
        // the loop as drawn doesn't depend on the chain's length: any valid count builds the bike
        let probe = Drivetrain { chain_links: drivetrain.chain_links.max(100), ..drivetrain.clone() };
        let bike = SimBike::new(&linkage, &probe)?;
        let pose = bike.pose(0.0);
        let enabled = |i: usize| drivetrain.rollers[i].enabled;
        chain_path(&bike, &pose, drivetrain.derailleur.photo_gear, bike.cage_abs(&pose, 0.0), &enabled).ok().map(|p| p.length / CHAIN_PITCH_M)
    };
    if let (true, Some(l)) = (setup.params.chain_from_photo, photo_links) {
        drivetrain.chain_links = ((l / 2.0).round() * 2.0).max(2.0) as u32;
    }
    Ok((linkage, drivetrain, photo_links))
}

fn check_bike(bike_id: &str) -> Result<(), IpcError> {
    if bikelog::is_valid_id(bike_id) {
        Ok(())
    } else {
        Err(IpcError::new(IpcErrorKind::InvalidArgument, format!("{bike_id:?} is not a bike id")))
    }
}

/// The bike's setup; with `frame`, in that photo frame (the axles just clicked).
pub fn get_sim_setup_via(data_dir: &Path, bike_id: &str, frame: Option<PhotoFrame>) -> Result<SimSetupView, IpcError> {
    check_bike(bike_id)?;
    let file = bikelog::read_bike_file(data_dir, bike_id)?;
    let stored_frame = file.drivetrain.as_ref().and_then(|d| d.photo.as_ref()).map(|p| p.frame);
    let photo_file = file.drivetrain.as_ref().and_then(|d| d.photo.as_ref()).map(|p| p.file.clone());
    let wheelbase = frame.map(|f| f.wheelbase_m).or(file.linkage.as_ref().map(|l| l.wheelbase_m)).unwrap_or(1.25);
    let linkage = file.linkage.clone().unwrap_or_else(|| starter_linkage(wheelbase, 0.15));
    let drivetrain = file.drivetrain.clone().unwrap_or_else(|| Drivetrain::typical([0.43 * wheelbase / 1.28, -0.02], 0));
    // a frame just clicked re-places the photo; the stored one otherwise
    let frame = frame.or(stored_frame);
    let setup = frame.map(|f| to_px(&linkage, &drivetrain, &f, photo_file.clone()));
    Ok(SimSetupView {
        bike_id: bike_id.to_string(),
        has_linkage: file.linkage.is_some(),
        has_drivetrain: file.drivetrain.is_some(),
        frame,
        setup,
        params: params_of(&drivetrain),
        wheelbase_m: linkage.wheelbase_m,
        rear_travel_m: linkage.rear_travel_m,
        photo_file,
    })
}

/// C3 §3.15 `get_sim_setup(bike_id, frame)`: the bike's linkage and
/// drivetrain in photo pixels. `frame` is the axles just clicked (and the
/// wheelbase); null uses the frame saved with the photo, and with neither
/// `setup` is null.
#[tauri::command(async)]
pub fn get_sim_setup(bike_id: String, frame: Option<PhotoFrame>, data_dir: tauri::State<'_, DataDir>) -> Result<SimSetupView, IpcError> {
    get_sim_setup_via(&data_dir.0, &bike_id, frame)
}

/// Saves the setup into the bike's file (linkage and drivetrain, newer wins).
pub fn save_sim_setup_via(data_dir: &Path, bike_id: &str, setup: &SetupPx) -> Result<SimSetupView, IpcError> {
    check_bike(bike_id)?;
    let file = bikelog::read_bike_file(data_dir, bike_id)?;
    let now = now_ms();
    let (linkage, drivetrain, _) = resolve(setup, file.linkage.as_ref(), now)?;
    bikelog::save_linkage(data_dir, bike_id, &linkage)?;
    bikelog::save_drivetrain(data_dir, bike_id, &drivetrain)?;
    get_sim_setup_via(data_dir, bike_id, None)
}

/// C3 §3.15 `save_sim_setup(bike_id, setup)`: converts the pixel setup to
/// metres and saves it as the bike's `linkage` and `drivetrain`.
#[tauri::command(async)]
pub fn save_sim_setup(bike_id: String, setup: SetupPx, data_dir: tauri::State<'_, DataDir>) -> Result<SimSetupView, IpcError> {
    save_sim_setup_via(&data_dir.0, &bike_id, &setup)
}

/// C3 §3.15 `set_bike_photo(bike_id, path)`: copies the photo beside the
/// bike's file; returns its file name. Its frame is set by clicking the
/// axles, then saving the setup.
#[tauri::command(async)]
pub fn set_bike_photo(bike_id: String, path: String, data_dir: tauri::State<'_, DataDir>) -> Result<String, IpcError> {
    check_bike(&bike_id)?;
    Ok(bikelog::save_bike_photo(&data_dir.0, &bike_id, Path::new(&path))?)
}

/// C3 §3.15 `get_bike_photo(bike_id, file)`: the photo's bytes.
#[tauri::command(async)]
pub fn get_bike_photo(bike_id: String, file: String, data_dir: tauri::State<'_, DataDir>) -> Result<tauri::ipc::Response, IpcError> {
    Ok(tauri::ipc::Response::new(bikelog::read_bike_photo(&data_dir.0, &bike_id, &file)?))
}

/// `sim_kinematics`'s return.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct KinematicsView {
    /// The curves and drawings.
    #[serde(flatten)]
    pub kinematics: Kinematics,
    /// The chain the photo implies, links (fractional), when it can be drawn.
    pub photo_links: Option<f64>,
    /// The photo frame the metres are in (to draw them on the photo).
    pub frame: PhotoFrame,
}

/// The photo frame of a resolved setup, from its axles.
fn frame_of(setup: &SetupPx) -> PhotoFrame {
    PhotoFrame { rear_axle_px: setup.points["rear_axle"], front_axle_px: setup.points["front_axle"], wheelbase_m: setup.wheelbase_m }
}

/// The kinematics of an (unsaved) setup.
pub fn sim_kinematics_via(setup: &SetupPx, gear: usize, samples: usize) -> Result<KinematicsView, IpcError> {
    let (linkage, drivetrain, photo_links) = resolve(setup, None, 0)?;
    let model = Model::new(&linkage, &drivetrain, setup.params.cog_height_m)?;
    let frame = drivetrain.photo.as_ref().map_or_else(|| frame_of(setup), |p| p.frame);
    Ok(KinematicsView { kinematics: model.kinematics(gear, samples), photo_links, frame })
}

/// C3 §3.15 `sim_kinematics(setup, gear, samples)` (async): every gear's
/// growth, kickback, cage angle, loop change and clearance through travel,
/// and the chosen gear drawn at each of `samples` travels. Errors:
/// `invalid_argument` (a point missing, a linkage that locks before full
/// travel, a chain that can't close the loop).
#[tauri::command(async)]
pub fn sim_kinematics(setup: SetupPx, gear: usize, samples: usize) -> Result<KinematicsView, IpcError> {
    sim_kinematics_via(&setup, gear, samples)
}

/// A drivetrain run as a sim result's `drivetrain` component and its tracks:
/// `chain` (xy, one per link, m), `points` (xy, labelled with the moving
/// points' names, m), `wheel_angle` (angle, labelled with the wheels' roles,
/// rad), then one scalar track per channel under the channel's name and unit.
/// The component carries the gear, link count, wheels, totals, the bumps and
/// the photo frame the app draws over.
///
/// A second component, `terrain`, is the ground the rear wheel follows
/// ([`BumpTrain::ground_height`]: a rigid tyre on a level frame) for drawing
/// the wheel rolling over it: `{ wheel_radius_m, window_m }` and the tracks
/// `ground` (xy × [`GROUND_POINTS`], m: the ground under a window of
/// `window_m` centred on the rear axle, in the bike's frame, so it scrolls
/// past as the bike moves) and `distance` (scalar, m travelled).
pub fn run_result(r: &DynResult, bike: &SimBike, frame: &PhotoFrame, input: &BumpTrain, ground_at: &dyn Fn(f64) -> f64, sag_m: f64) -> SimResult {
    let dt = "drivetrain".to_string();
    let mut components = serde_json::Map::new();
    components.insert(
        dt.clone(),
        serde_json::json!({
            "gear": r.gear,
            "nodes": r.nodes,
            "wheels": r.wheels.iter().map(|(role, radius, teeth)| serde_json::json!({"role": role, "radius_m": radius, "teeth": teeth})).collect::<Vec<_>>(),
            "summary": r.summary,
            "frame": frame,
            "input": input,
        }),
    );
    let mut tracks = vec![
        Track { name: "chain".into(), component: dt.clone(), kind: TrackKind::Xy, count: r.nodes, unit: "m".into(), labels: None, values: r.node_xy.clone() },
        Track { name: "points".into(), component: dt.clone(), kind: TrackKind::Xy, count: r.point_names.len(), unit: "m".into(), labels: Some(r.point_names.clone()), values: r.point_xy.clone() },
        Track { name: "wheel_angle".into(), component: dt.clone(), kind: TrackKind::Angle, count: r.wheels.len(), unit: "rad".into(), labels: Some(r.wheels.iter().map(|w| w.0.clone()).collect()), values: r.wheel_angle.clone() },
    ];
    for c in &r.channels {
        tracks.push(Track { name: c.name.clone(), component: dt.clone(), kind: TrackKind::Scalar, count: 1, unit: c.unit.clone(), labels: None, values: c.values.clone() });
    }

    // the ground, in the bike's frame: flat at the tyre's bottom at sag
    let tr = "terrain".to_string();
    let wheel_r = bike.drivetrain.wheel_radius_m;
    let axle_i = r.point_names.iter().position(|n| n == "rear_axle");
    let base_y = bike.pose(sag_m).seatstay_point(bike.points.rear_axle)[1] - wheel_r;
    let np = r.point_names.len();
    let mut ground = Vec::with_capacity(r.frame_t_s.len() * GROUND_POINTS * 2);
    let mut distance = Vec::with_capacity(r.frame_t_s.len());
    for (f, &t) in r.frame_t_s.iter().enumerate() {
        let d = input.speed_mps * t;
        let axle_x = axle_i.map_or(0.0, |i| r.point_xy[(f * np + i) * 2] as f64);
        for k in 0..GROUND_POINTS {
            let dx = GROUND_WINDOW_M * (k as f64 / (GROUND_POINTS - 1) as f64 - 0.5);
            ground.push((axle_x + dx) as f32);
            ground.push((base_y + ground_at(d + dx)) as f32);
        }
        distance.push(d as f32);
    }
    components.insert(tr.clone(), serde_json::json!({"wheel_radius_m": wheel_r, "window_m": GROUND_WINDOW_M}));
    tracks.push(Track { name: "ground".into(), component: tr.clone(), kind: TrackKind::Xy, count: GROUND_POINTS, unit: "m".into(), labels: None, values: ground });
    tracks.push(Track { name: "distance".into(), component: tr, kind: TrackKind::Scalar, count: 1, unit: "m".into(), labels: None, values: distance });
    SimResult { frame_t_s: r.frame_t_s.iter().map(|&t| t as f32).collect(), components, tracks }
}

/// Points along the drawn ground (a 10 mm step over [`GROUND_WINDOW_M`]).
pub const GROUND_POINTS: usize = 301;
/// Length of ground drawn round the rear axle, metres.
pub const GROUND_WINDOW_M: f64 = 3.0;

/// A run's bytes: `IDLM` v1 ([`crate::sim_result_wire`]) of [`run_result`].
pub fn encode_run(r: &DynResult, bike: &SimBike, frame: &PhotoFrame, input: &BumpTrain) -> Vec<u8> {
    encode_sim_result(&run_result(r, bike, frame, input, &|d| input.ground_height(d), input.sag_m))
}

/// Riding over bumps instead of prescribing the travel (whole-bike sim spec
/// §9, stride 3): the bike whose springs ride, and the bumps' shape. The
/// bump train gives the speed, count, spacing and lead.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct RideRequest {
    /// The bike whose parameters (masses, shock, pressures, clicks, tyre) ride.
    pub bike_id: String,
    /// Each bump's height, m (negative: a step down).
    pub bump_height_m: f64,
    /// Each bump's length along the trail, m.
    pub bump_length_m: f64,
    /// Mean crank torque while riding, N·m; 0 coasts. Absent: 0.
    #[serde(default)]
    pub pedal_torque_nm: f64,
    /// Cadence, rpm. Absent: 80.
    #[serde(default = "default_cadence")]
    pub cadence_rpm: f64,
}

fn default_cadence() -> f64 {
    80.0
}

/// Runs the dynamics for an (unsaved) setup and encodes it.
pub fn run_drivetrain_sim_via(setup: &SetupPx, gear: usize, input: &BumpTrain, ride: Option<(&RideRequest, &Path)>, progress: &mut dyn FnMut(f64)) -> Result<Vec<u8>, IpcError> {
    let (linkage, drivetrain, _) = resolve(setup, None, 0)?;
    let frame = frame_of(setup);
    let model = Model::new(&linkage, &drivetrain, setup.params.cog_height_m)?;
    let bike = &model.bike;
    let Some((req, root)) = ride else {
        return Ok(encode_run(&model.run_prescribed(gear, input, progress)?, bike, &frame, input));
    };
    // ride the rear end over the bumps; the chain runs on the travel that gives
    let file = bikelog::read_bike_file(root, &req.bike_id)?;
    let (rear, _) = model.rear_end(&bikelog::effective_parameters(&file, now_ms()))?;
    let bumps = BumpRide { height_m: req.bump_height_m, length_m: req.bump_length_m, pedal_torque_nm: req.pedal_torque_nm, cadence_rpm: req.cadence_rpm };
    let BumpRun { ride: out, terrain, chain: r } = model.run_bumps(gear, &rear, input, &bumps, progress)?;
    let mut result = run_result(&r, bike, &frame, &BumpTrain { sag_m: out.sag_m, ..*input }, &|d| terrain.height(d), out.sag_m);
    // the ride's own channels, at the run's frames
    let at = |v: &[f64], t: f64| {
        let i = ((t * 1000.0).round() as usize).min(v.len() - 1);
        v[i] as f32
    };
    let deflection_mm: Vec<f64> = out.tyre_deflection_m.iter().map(|d| d * 1000.0).collect();
    let ride_tracks = [("Tyre force", &out.tyre_n, "N"), ("Shock force", &out.shock_n, "N"), ("Tyre deflection", &deflection_mm, "mm")];
    for (name, v, unit) in ride_tracks {
        let values = result.frame_t_s.iter().map(|&t| at(v, t as f64)).collect();
        result.tracks.push(Track { name: name.into(), component: "drivetrain".into(), kind: TrackKind::Scalar, count: 1, unit: unit.into(), labels: None, values });
    }
    if let Some(d) = result.components.get_mut("drivetrain").and_then(|c| c.as_object_mut()) {
        d.insert("rim_strikes".into(), serde_json::json!(out.rim_strikes));
    }
    Ok(encode_sim_result(&result))
}

/// Replaying a recorded ride instead of a bump train (sim spec §5): a
/// stretch of a library session, its rear travel from the physics estimator.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ReplayRequest {
    /// The session.
    pub session_id: String,
    /// Start of the stretch, s from the session's first sample.
    pub from_s: f64,
    /// End of the stretch, s.
    pub to_s: f64,
    /// IMU0's low-pass cut-off, Hz. Absent: 100.
    #[serde(default)]
    pub cutoff_hz: Option<f64>,
}

fn physics_error(e: idl_library::physics::PhysicsError) -> IpcError {
    use idl_library::physics::PhysicsErrorKind as K;
    let kind = match e.kind {
        K::NotFound => IpcErrorKind::NotFound,
        K::NotCalibrated | K::Unusable => IpcErrorKind::InvalidArgument,
        K::Io => IpcErrorKind::Io,
        K::Solve | K::Cancelled => IpcErrorKind::Internal,
    };
    IpcError::new(kind, e.message)
}

/// Runs the dynamics for an (unsaved) setup over a recorded stretch and
/// encodes it, with a "Speed" track (m/s). The recorded travel is held
/// within this bike's travel; the ground is drawn flat. `progress` hears
/// the phase and, while simulating, the fraction done.
pub fn run_replay_via(setup: &SetupPx, gear: usize, req: &ReplayRequest, root: &Path, progress: &mut dyn FnMut(&str, Option<f64>)) -> Result<Vec<u8>, IpcError> {
    let (linkage, drivetrain, _) = resolve(setup, None, 0)?;
    let frame = frame_of(setup);
    let model = Model::new(&linkage, &drivetrain, setup.params.cog_height_m)?;
    let cutoff = req.cutoff_hz.unwrap_or(idl_rs::sim::replay::DEFAULT_CUTOFF_HZ);
    let rp = idl_library::replay::replay(root, &req.session_id, req.from_s, req.to_s, cutoff, false, &mut |p| progress(p, None)).map_err(physics_error)?;
    let (exc, r) = model.run_recorded(gear, &rp.excitation, &mut |f| progress("simulating", Some(f)))?;
    let mut sorted = exc.travel_m.clone();
    sorted.sort_by(f64::total_cmp);
    let sag = sorted[sorted.len() / 2];
    let input = BumpTrain { speed_mps: rp.mean_speed_mps.max(0.1), sag_m: sag, depth_m: sag, count: 1, ..BumpTrain::default() };
    let mut result = run_result(&r, &model.bike, &frame, &input, &|_| 0.0, sag);
    let speed = result.frame_t_s.iter().map(|&t| exc.at(t as f64).speed_mps as f32).collect();
    result.tracks.push(Track { name: "Speed".into(), component: "drivetrain".into(), kind: TrackKind::Scalar, count: 1, unit: "m/s".into(), labels: None, values: speed });
    if let Some(d) = result.components.get_mut("drivetrain").and_then(|c| c.as_object_mut()) {
        d.insert("travel_unsolved".into(), serde_json::json!(rp.unsolved));
    }
    Ok(encode_sim_result(&result))
}

/// C3 §3.15 `run_drivetrain_sim(setup, gear, input, ride, replay, progress)` (async):
/// the chain loop through a bump train, frame by frame, as `IDLM` v1 bytes
/// ([`encode_run`]). With `ride`, the bike's rear end rides over bumps of
/// that shape at the train's speed, count and spacing, and the chain runs on
/// the travel that gives (adding the "Tyre force" and "Shock force" tracks).
/// With `replay`, a recorded stretch drives it instead ([`run_replay_via`]);
/// `input` and `ride` are then ignored. Progress: `phase` `"estimating
/// travel"` and `"reading IMU0"` (no total) on a replay, then `"simulating"`,
/// `done` of `total` = 1000.
/// Errors: `invalid_argument` (the setup or the bumps), as `sim_kinematics`.
#[tauri::command(async)]
pub fn run_drivetrain_sim(setup: SetupPx, gear: usize, input: BumpTrain, ride: Option<RideRequest>, replay: Option<ReplayRequest>, progress: tauri::ipc::Channel<Progress>, data_dir: tauri::State<'_, DataDir>) -> Result<tauri::ipc::Response, IpcError> {
    if let Some(req) = replay {
        let bytes = run_replay_via(&setup, gear, &req, data_dir.0.as_path(), &mut |phase, f| {
            let _ = progress.send(Progress { done: f.map_or(0, |f| (f * 1000.0) as u64), total: f.map(|_| 1000), phase: phase.into() });
        })?;
        return Ok(tauri::ipc::Response::new(bytes));
    }
    let bytes = run_drivetrain_sim_via(&setup, gear, &input, ride.as_ref().map(|r| (r, data_dir.0.as_path())), &mut |f| {
        let _ = progress.send(Progress { done: (f * 1000.0) as u64, total: Some(1000), phase: "simulating".into() });
    })?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// The suspension at the drawing `setup` with bike `bike_id`'s parameters
/// and log (see [`sim_suspension`]).
pub fn sim_suspension_via(data_root: &Path, bike_id: &str, setup: &SetupPx, now: i64) -> Result<Suspension, IpcError> {
    let file = bikelog::read_bike_file(data_root, bike_id)?;
    let (linkage, drivetrain, _) = resolve(setup, None, now)?;
    // the springs don't need a chain that reaches: a short one mustn't stop them
    let drivetrain = Drivetrain { chain_links: drivetrain.chain_links.max(100), ..drivetrain };
    let model = Model::new(&linkage, &drivetrain, setup.params.cog_height_m)?;
    Ok(suspension(&file, &model, &bikelog::effective_parameters(&file, now)))
}

/// C3 §3.15 `sim_suspension(bike_id, setup)` (async): the shock's stroke
/// and leverage through travel from the drawing `setup`, the air springs
/// from bike `bike_id`'s parameters (assumed values listed where one is
/// missing), the static loads from the centre of mass point, the sag those
/// give, and the springs fitted to every sag measurement in the bike's log
/// (`fork.sag_mm`, `shock.sag_mm` notes). Errors: `NotFound` for an
/// unknown bike, `InvalidArgument` for a drawing that isn't a linkage.
#[tauri::command(async)]
pub fn sim_suspension(bike_id: String, setup: SetupPx, data_dir: tauri::State<'_, DataDir>) -> Result<Suspension, IpcError> {
    sim_suspension_via(&data_dir.0, &bike_id, &setup, now_ms())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("idl1-bridge-sim-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn frame() -> PhotoFrame {
        PhotoFrame { rear_axle_px: [400.0, 900.0], front_axle_px: [2000.0, 900.0], wheelbase_m: 1.28 }
    }

    fn gt_setup(root: &Path) -> SetupPx {
        bikelog::save_bike(root, &bikelog::Bike { bike_id: "gt".into(), name: "GT".into(), name_updated_at_ms: 1, fields: Vec::new(), fields_updated_at_ms: 0, ..Default::default() }).unwrap();
        let mut setup = get_sim_setup_via(root, "gt", Some(frame())).unwrap().setup.unwrap();
        setup.rear_travel_m = 0.16;
        setup
    }

    #[test]
    fn get_sim_setup_without_a_frame_has_no_pixels_and_with_one_puts_the_axles_where_clicked() {
        // Arrange
        let root = temp_root();
        let _ = gt_setup(&root);

        // Act
        let none = get_sim_setup_via(&root, "gt", None).unwrap();
        let some = get_sim_setup_via(&root, "gt", Some(frame())).unwrap();

        // Assert
        assert!(none.setup.is_none() && !none.has_linkage);
        let s = some.setup.unwrap();
        assert_eq!(s.points["rear_axle"], [400.0, 900.0]);
        assert!(s.points["main_pivot"][1] < 900.0, "above the axle is up the image");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn save_sim_setup_round_trips_the_pixels_through_metres() {
        // Arrange: the derailleur measured at the lower jockey, 12 N back, 27 N to pull, 1 mm of play
        let root = temp_root();
        let mut setup = gt_setup(&root);
        setup.params.spring_force_n = vec![[0.0, 12.0], [60.0, 18.0]];
        setup.params.pull_force_n = 27.0;
        setup.params.clutch_free_play_mm = 1.0;

        // Act
        save_sim_setup_via(&root, "gt", &SetupPx { photo_file: Some("gt.photo.jpg".into()), ..setup.clone() }).unwrap();
        let back = get_sim_setup_via(&root, "gt", None).unwrap();

        // Assert
        assert!(back.has_linkage && back.has_drivetrain);
        let b = back.setup.unwrap();
        for (k, v) in &setup.points {
            let w = b.points[k];
            assert!((v[0] - w[0]).abs() < 1e-6 && (v[1] - w[1]).abs() < 1e-6, "{k}");
        }
        let file = bikelog::read_bike_file(&root, "gt").unwrap();
        let (q, dr) = (&b.params, &file.drivetrain.as_ref().unwrap().derailleur);
        assert!((q.pull_force_n - 27.0).abs() < 1e-9 && (q.spring_force_n[1][1] - 18.0).abs() < 1e-9 && (q.clutch_free_play_mm - 1.0).abs() < 1e-9, "{q:?}");
        let arm = dr.lower_jockey_arm_m();
        assert!((dr.clutch_torque_nm - 15.0 * arm).abs() < 1e-9 && (dr.spring_torque(0.0) - 12.0 * arm).abs() < 1e-9);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn sim_kinematics_chain_from_photo_takes_the_photos_loop_to_the_nearest_even_link() {
        // Arrange
        let root = temp_root();
        let mut setup = gt_setup(&root);
        setup.params.chain_from_photo = true;
        setup.params.chain_links = 2;

        // Act
        let k = sim_kinematics_via(&setup, 5, 3).unwrap();

        // Assert
        let l = k.photo_links.unwrap();
        assert_eq!(k.kinematics.chain_links, ((l / 2.0).round() * 2.0) as u32, "{l}");
        assert!(k.kinematics.unclosed.len() + k.kinematics.snapshots.len() == 3);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn sim_kinematics_centre_of_mass_point_sets_the_anti_squat_height() {
        // Arrange: a centre of mass 1.0 m over the ground line
        let root = temp_root();
        let mut setup = gt_setup(&root);
        let fit = sim_kinematics_via(&setup, 5, 3).unwrap().kinematics.chain_fit.unwrap();
        setup.params.chain_links = (((fit.0 + fit.1) / 4.0).round() * 2.0) as u32;
        setup.params.chain_from_photo = false;
        let f = frame();
        let r = setup.params.wheel_radius_m;
        setup.points.insert("centre_of_mass".into(), f.to_px([0.6, 1.0 - r]));

        // Act
        let k = sim_kinematics_via(&setup, 5, 3).unwrap();

        // Assert
        assert!((k.kinematics.cog_height_m - 1.0).abs() < 1e-6, "{}", k.kinematics.cog_height_m);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn sim_kinematics_gives_every_gear_and_a_snapshot_per_sample() {
        // Arrange
        let root = temp_root();
        let mut setup = gt_setup(&root);
        let fit = sim_kinematics_via(&setup, 5, 3).unwrap().kinematics.chain_fit.unwrap();
        setup.params.chain_links = (((fit.0 + fit.1) / 4.0).round() * 2.0) as u32;
        setup.params.chain_from_photo = false;

        // Act
        let k = sim_kinematics_via(&setup, 5, 5).unwrap();

        // Assert
        assert_eq!(k.kinematics.gears.len() + k.kinematics.failed.len(), 12);
        assert_eq!(k.kinematics.snapshots.len(), 5);
        assert_eq!(k.kinematics.anti_squat_pct.len(), k.kinematics.gears.len());
        assert!(k.kinematics.anti_squat_pct.iter().all(|g| g.len() == 5 && g.iter().all(|v| v.is_some_and(f64::is_finite))));
        let drawn = k.kinematics.drawn.unwrap();
        assert_eq!(drawn.cage_deg, 0.0);
        assert!(k.kinematics.snapshots[0].pins.len() as u32 + 1 >= setup.params.chain_links, "{} pins", k.kinematics.snapshots[0].pins.len());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn run_drivetrain_sim_encodes_idlm_v1_with_every_track() {
        // Arrange
        let root = temp_root();
        let mut setup = gt_setup(&root);
        let fit = sim_kinematics_via(&setup, 5, 3).unwrap().kinematics.chain_fit.unwrap();
        setup.params.chain_links = (((fit.0 + fit.1) / 4.0).round() * 2.0) as u32;
        setup.params.chain_from_photo = false;
        let input = BumpTrain { count: 1, lead_s: 0.05, ..BumpTrain::default() };

        // Act
        let bytes = run_drivetrain_sim_via(&setup, 5, &input, None, &mut |_| {}).unwrap();

        // Assert
        assert_eq!(&bytes[0..4], b"IDLM");
        let hl = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
        let head: serde_json::Value = serde_json::from_slice(&bytes[12..12 + hl]).unwrap();
        let frames = head["frames"].as_u64().unwrap() as usize;
        let nodes = head["components"]["drivetrain"]["nodes"].as_u64().unwrap() as usize;
        let tracks = head["tracks"].as_array().unwrap();
        assert_eq!(tracks[0]["name"], "chain");
        assert_eq!(tracks[0]["count"].as_u64().unwrap() as usize, nodes);
        assert!(tracks.iter().any(|t| t["name"] == "Cage angle" && t["kind"] == "scalar"));
        let per_frame: usize = 1 + tracks.iter().map(|t| t["count"].as_u64().unwrap() as usize * if t["kind"] == "xy" { 2 } else { 1 }).sum::<usize>();
        let body = (12 + hl + 3) / 4 * 4;
        assert_eq!(bytes.len() - body, 4 * frames * per_frame);
        assert!(head["components"]["terrain"]["wheel_radius_m"].as_f64().unwrap() > 0.2);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn run_result_terrain_ground_under_the_rear_axle_is_one_wheel_radius_below_it_every_frame() {
        // Arrange
        let root = temp_root();
        let mut setup = gt_setup(&root);
        let fit = sim_kinematics_via(&setup, 5, 3).unwrap().kinematics.chain_fit.unwrap();
        setup.params.chain_links = (((fit.0 + fit.1) / 4.0).round() * 2.0) as u32;
        setup.params.chain_from_photo = false;
        let input = BumpTrain { count: 1, lead_s: 0.05, ..BumpTrain::default() };
        let (linkage, drivetrain) = from_px(&setup, None, 0).unwrap();
        let model = Model::new(&linkage, &drivetrain, DEFAULT_COG_HEIGHT_M).unwrap();
        let r = model.run_prescribed(5, &input, &mut |_| {}).unwrap();

        // Act
        let res = run_result(&r, &model.bike, &frame(), &input, &|d| input.ground_height(d), input.sag_m);

        // Assert: the middle ground point is under the axle, a wheel radius down
        let ground = res.tracks.iter().find(|t| t.name == "ground").unwrap();
        let (np, ai) = (r.point_names.len(), r.point_names.iter().position(|n| n == "rear_axle").unwrap());
        let mid = GROUND_POINTS / 2;
        let mut worst = 0.0f64;
        for f in 0..r.frame_t_s.len() {
            let g = [ground.values[(f * GROUND_POINTS + mid) * 2] as f64, ground.values[(f * GROUND_POINTS + mid) * 2 + 1] as f64];
            let a = [r.point_xy[(f * np + ai) * 2] as f64, r.point_xy[(f * np + ai) * 2 + 1] as f64];
            assert!((g[0] - a[0]).abs() < 1e-6);
            worst = worst.max((a[1] - g[1] - drivetrain.wheel_radius_m).abs());
        }
        assert!(worst < 1e-3, "the tyre is {:.2} mm off the ground", worst * 1000.0);
        let _ = std::fs::remove_dir_all(&root);
    }
    #[test]
    fn sim_suspension_logged_sag_is_fitted_and_the_fit_predicts_it() {
        // Arrange: a sag test at 220 / 75 psi, then again with a 10 kg pack
        let root = temp_root();
        let setup = gt_setup(&root);
        let set = |v: &[(&str, serde_json::Value)], t: i64| {
            let values = v.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
            bikelog::set_parameters(&root, "gt", &values, "", "pc", t).unwrap();
        };
        set(&[("mass.bike_kg", serde_json::json!(18.1)), ("rider.mass_kg", serde_json::json!(79.4))], 1);
        set(&[("shock.psi", serde_json::json!(220)), ("fork.psi", serde_json::json!(75))], 2);
        set(&[("shock.sag_mm", serde_json::json!(18.0)), ("fork.sag_mm", serde_json::json!(42.0))], 3);
        set(&[("rider.carried_kg", serde_json::json!(10.0)), ("shock.sag_mm", serde_json::json!(20.5)), ("fork.sag_mm", serde_json::json!(47.0))], 4);

        // Act
        let v = sim_suspension_via(&root, "gt", &setup, 10).unwrap();

        // Assert
        assert_eq!(v.tests.len(), 4);
        let (f, s) = (v.fork_fit.unwrap(), v.shock_fit.unwrap());
        assert_eq!((f.unknowns, s.unknowns), (2, 2));
        assert!(f.rms_mm < 1.0 && s.rms_mm < 1.0, "{} {}", f.rms_mm, s.rms_mm);
        assert!(v.tests.iter().all(|t| (t.fitted_mm.unwrap() - t.measured_mm).abs() < 1.5), "{:?}", v.tests);
        assert!(v.leverage.iter().all(|l| *l > 1.5 && *l < 4.5), "{:?}", v.leverage);
        let _ = std::fs::remove_dir_all(&root);
    }
    #[test]
    fn run_drivetrain_sim_riding_over_bumps_adds_the_ride_tracks() {
        // Arrange
        let root = temp_root();
        let setup = gt_setup(&root);
        let values = [("shock.psi".to_string(), serde_json::json!(220)), ("mass.bike_kg".to_string(), serde_json::json!(18.1)), ("rider.mass_kg".to_string(), serde_json::json!(79.4))].into();
        bikelog::set_parameters(&root, "gt", &values, "", "pc", 1).unwrap();
        let input = BumpTrain { count: 2, lead_s: 0.1, speed_mps: 5.0, ..BumpTrain::default() };
        let ride = RideRequest { bike_id: "gt".into(), bump_height_m: 0.08, bump_length_m: 0.6, pedal_torque_nm: 40.0, cadence_rpm: 80.0 };

        // Act
        let bytes = run_drivetrain_sim_via(&setup, 5, &input, Some((&ride, root.as_path())), &mut |_| {}).unwrap();

        // Assert
        let header_len = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
        let header = std::str::from_utf8(&bytes[12..12 + header_len]).unwrap();
        assert!(header.contains(r#""Tyre force""#) && header.contains(r#""Shock force""#), "{header}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn run_replay_via_a_session_not_in_the_library_is_not_found() {
        // Arrange
        let root = temp_root();
        let setup = gt_setup(&root);
        let req = ReplayRequest { session_id: "0123456789abcdef0123456789abcdef".into(), from_s: 0.0, to_s: 10.0, cutoff_hz: None };

        // Act
        let r = run_replay_via(&setup, 5, &req, &root, &mut |_, _| {});

        // Assert
        assert_eq!(r.unwrap_err().kind, IpcErrorKind::NotFound);
        let _ = std::fs::remove_dir_all(&root);
    }
}
