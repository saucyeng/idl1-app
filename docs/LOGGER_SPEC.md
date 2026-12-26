# Logger specification

**Status:** contract, in force. Changes need Isaac's yes.

What the loggers record and how they talk to the app: hardware, the `.idl0` log format, WiFi, Bluetooth and the
configuration file. Two loggers exist and both are supported: **IDL0** (writes `.idl0`, §5) and **IDL1** (writes
`.idl1`, [specs/idl1-file-format.md](specs/idl1-file-format.md)). Everything else here applies to both unless it says
otherwise.

Section numbers are cited from code and do not change; the numbering starts at 3. A `**TODO:**` marks a gap in the
specification itself.

**The split.** While recording, the firmware does raw capture only: sensor bytes to the SD card, no filtering,
integration or conditioning. Outside a recording (boot, calibration, transfer, config) it may compute what that task
needs. Analysis never runs on the logger. Log files are immutable once recorded.

---

## 3. Hardware

### 3.1 Microcontroller
- **Module:** Seeed Studio XIAO ESP32-C6
- **SPI bus:** All high-speed sensors share SPI2, individual CS per device

### 3.2 IMUs — LSM6DSO32TR ×3
- ±32g accel, up to 1600 Hz ODR
- **IMU0:** Sprung mass (onboard PCB)
- **IMU1:** Front unsprung (fork, remote via harness)
- **IMU2:** Rear unsprung (swingarm, remote via harness) — absent on hardtails
- Index = fixed physical location, never sequential enumeration

### 3.3 GPS — u-blox MAX-M10S (IDL0) / SAM-M10Q (IDL1)
- Antenna: Linx ANT-GNSSCP-TH25L1 ceramic patch (50mm ground plane, 50Ω RF trace)
- Interface: UART. 1–10 Hz configurable.
- Role: absolute time anchor + GPS track for mapping/sectors

**IDL1:** a u-blox SAM-M10Q (M10 SPG 5.10 firmware, protocol 34.10), antenna
on the module. Both UART directions are wired (GPIO16 host TX → module RXD,
module TXD → GPIO17); RESET_N, SAFEBOOT_N, EXTINT and TIMEPULSE are not. IDL0's
MAX-M10S had an open TX trace and ran at factory defaults (9600 bit/s, 1 Hz).
At every boot the IDL1 firmware finds the module at 9600 or 115200 bit/s
(a UBX-MON-VER poll), moves it to 115200 bit/s, and applies the §8 `gps`
block with UBX-CFG-VALSET to the **RAM layer only**, waiting for each
UBX-ACK. Nothing is saved to the module's flash: with no reset or safe-boot
pin, a bad saved setting could not be undone. A config push reboots the
logger (§8 "Push transport"), so the settings change only at boot. A
failure is reported (§7.3 `GPSConfig`, the GPS_CONFIG record) and leaves
the module streaming NMEA on whatever it last ran. The logger reads RMC and
GGA only. References: u-blox M10 SPG 5.10 Interface Description
(UBX-21035062 R03) for the keys; SAM-M10Q data sheet (UBX-22013293) for the
rate limits below.

### 3.4 Analog Inputs
- **PRESSURE_FRONT, PRESSURE_REAR** — ESP32-C6 ADC, 12-bit, **0–3.3V max**
- General-purpose: any 0–3.3V source. Primary use: brake pressure.
- v1 status: pins wired to harness, physically unconnected
- ⚠️ **No input protection. User must voltage-divide external sensors to ≤3.3V.**
- App applies user-defined scale/offset (from datasheet) to convert counts → engineering units

### 3.5 Wheel Speed
- **SPEED_FRONT, SPEED_REAR** — Hall effect sensor, active-low digital pulse
- Interrupt-driven, timestamped per pulse (not polled)
- ISR: `IRAM_ATTR`, queued via `xQueueSendFromISR`
- Supports: MTB rotor (12 pt/rev), tone ring (~60 pt/rev), or any user-defined PPR
- Velocity: `circumference_mm / (ppr × Δt_µs) × 3.6` → km/h

### 3.6 Device Identification

Each ESP32-C6 has a unique 6-byte MAC accessible via `esp_efuse_mac_get_default()`. From it the firmware derives two identifiers that are visible across the transport surface:

| Identifier | Source | Format | Visible in |
|------------|--------|--------|------------|
| `device_id` | All 6 MAC bytes | 12-char lowercase hex (e.g. `7c87ce4a32f1`) | Binary log header (§5.1), `idl0_config.json` `device_id` field (§8) |
| SSID suffix | Last 2 MAC bytes | 4-char uppercase hex (e.g. `B2C3`) | WiFi AP SSID `IDL0-XXXX` (§6) |
| BLE name suffix | Last 2 MAC bytes | 4-char uppercase hex | BLE advertised name `IDL0-XXXX` (§7) |

The firmware writes `device_id` into the binary log header at session start and into the `idl0_config.json` it persists. The companion app surfaces the same string in the Device tab so users can tell devices apart.

### 3.7 Connector — Deutsch DTM15-12PA

| Pin | Net | Function |
|-----|-----|----------|
| 1 | +3V3 | Power out |
| 2 | GND | Ground |
| 3 | SPI_SCK | SPI clock |
| 4 | MOSI | SPI data out |
| 5 | MISO | SPI data in |
| 6 | IMU_CS_FRONT | CS — IMU1 |
| 7 | IMU_CS_REAR | CS — IMU2 |
| 8 | PRESSURE_FRONT | Analog |
| 9 | PRESSURE_REAR | Analog |
| 10 | SPEED_FRONT | Wheel pulse |
| 11 | SPEED_REAR | Wheel pulse |
| 12 | BUTTONS | User input |

### 3.8 PCB & Storage
- 4-layer PCB, KiCad 9.0, Seeed Fusion PCBA
- MicroSD 256 GB, SPI, peak write ~56 KB/s at max config
- Battery: 1–3 Ah LiPo via JST-PH 2.0 (J3)

**TODO:** LSM6DSO32 sample-rate ceiling (1600 Hz over SPI) not yet validated against hardware. Deferred until next hardware revision.

---

## 4. Firmware

### 4.1 Core Constraint
Zero processing. Read sensor registers. Write raw binary to SD. Nothing else.

### 4.2 Startup
1. Read `idl0_config.json` from SD root
2. Parse channel mask, sample rates, enabled sensors
3. Initialize peripherals
4. Write session file header
5. Await start trigger

### 4.3 Session Triggers
- Start/stop: button press OR BLE command (`CMD_START_LOGGING` / `CMD_STOP_LOGGING`)
- A button press while WiFi mode is up stops WiFi mode first, then starts
  recording (§10.4)
- WiFi is on-demand only — enabled via `CMD_WIFI_ON`, disabled via `CMD_WIFI_OFF`
- BLE stays active continuously (control plane). WiFi is data transfer only.

### 4.4 Record Loop
- Poll sensors at configured rates, write raw binary records
- GPS records interspersed as received
- Wheel pulses written per-interrupt event
- No computation on any value

### 4.5 Sensor Failure
If IMU SPI read fails: write zero-filled record with correct index and timestamp. Do not halt.

### 4.6 Partition Table
Dual-OTA layout on 4 MB flash. `partitions.csv`:
```
nvs,      data, nvs,     0x9000,  24K
phy_init, data, phy,     0xF000,   4K
otadata,  data, ota,     0x10000,  8K
ota_0,    app,  ota_0,   0x20000,  1600K
ota_1,    app,  ota_1,          ,  1600K
```

OTA update: app pushes `.bin` to `/ota` endpoint over WiFi (§6.1). ESP-IDF `esp_ota_ops.h` handles slot selection, streaming write, SHA-256 verification, and boot-partition switching. After an OTA-installed image boots, it is in pending-verify state until the app sends `CMD_OTA_CONFIRM` (§7.2); if it reboots before that confirmation, the bootloader rolls back to the previous slot. Rollback is armed by `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y` in `sdkconfig.defaults`; because this is a bootloader option, devices flashed before it was enabled require one USB reflash (the bootloader is never OTA-updated).

---

## 5. Binary Log Format

**Byte order:** All multi-byte integers are **little-endian** (ESP32 native byte order).

### 5.1 File Header

| Field | Type | Bytes | Notes |
|-------|------|-------|-------|
| Magic | u8[4] | 4 | `IDL0` |
| Schema version | u8 | 1 | = 3 |
| Session UUID | u8[16] | 16 | App converts to 32-char lowercase hex → `Session.sessionId` |
| Device ID | u8[6] | 6 | App converts to 12-char lowercase hex → `Session.deviceId` |
| Session start UTC | i64 | 8 | ms, GPS-anchored |
| Config CRC32 | u32 | 4 | |
| IMU channel mask | u32 | 4 | see §5.3 |
| IMU count | u8 | 1 | |
| IMU sample rate | u16 | 2 | Hz |
| GPS sample rate | u8 | 1 | Hz |
| Channel registry count | u8 | 1 | N entries follow |
| Channel registry | entry[] | N×40 | see §5.2 |
| End marker | u8[4] | 4 | `0xDEADBEEF` |

> **Note.** Per-sample timing is carried inside the records themselves (see §5.5 for IMU_SAMPLE and §5.6 for GPS_FIX). The header's `Session start UTC` field stays as the wall-clock anchor; the device clock used for record-level timestamps is anchored against it on first GPS fix.

**Config CRC32 algorithm.** CRC-32/ISO-HDLC (a.k.a. zlib/PKZIP/gzip CRC32):
- Polynomial: `0x04C11DB7` (reflected: `0xEDB88320`)
- Initial value: `0xFFFFFFFF`
- Reflect input / reflect output: yes
- Final XOR: `0xFFFFFFFF`

Computed by the firmware over the raw on-disk JSON bytes of `idl0_config.json` (§8), exactly as loaded from the SD card before any whitespace normalisation. Available in ESP-IDF as `esp_rom_crc32_le(0, buf, len)` from `<rom/crc.h>`.

This is a corruption / mismatch check only; not security.

### 5.2 Channel Registry Entry (40 bytes each)

Every data source — analog channels, wheel-speed counters, and each individual IMU axis — declares itself in the header. The parser reads the registry once and handles all channel types from a single code path.

| Field | Type | Bytes | Notes |
|-------|------|-------|-------|
| channel_id | u8 | 1 | unique per session, referenced in 0x03 records |
| data_type | u8 | 1 | 0=u8 1=u16 2=u32 3=i8 4=i16 5=i32 6=f32 7=f64 |
| sample_rate_hz | u16 | 2 | 0 = event-driven (not fixed rate) |
| scale | f32 | 4 | physical = stored × scale + offset |
| offset | f32 | 4 | added after scaling |
| name | u8[20] | 20 | null-terminated ASCII e.g. `IMU0_AccelX`, `WheelFront` |
| units | u8[8] | 8 | null-terminated ASCII e.g. `g`, `dps`, `pulse`, `bar` |

**Adding a new sensor:** add an entry to the channel registry. No other format change. Old app versions see an unknown channel_id in the registry, skip those 0x03 records, parse everything else normally. No new parser required.

**Current channels in registry at v3 launch:**
| ID | Name | Type | Rate (Hz) | Units | Scale | Offset |
|----|------|------|-----------|-------|-------|--------|
| 0  | IMU0_AccelX | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 1  | IMU0_AccelY | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 2  | IMU0_AccelZ | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 3  | IMU0_GyroX  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 4  | IMU0_GyroY  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 5  | IMU0_GyroZ  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 6  | IMU1_AccelX | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 7  | IMU1_AccelY | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 8  | IMU1_AccelZ | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 9  | IMU1_GyroX  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 10 | IMU1_GyroY  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 11 | IMU1_GyroZ  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 12 | IMU2_AccelX | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 13 | IMU2_AccelY | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 14 | IMU2_AccelZ | i16 | (configured) | g   | accel_range_g / 32768 | 0 |
| 15 | IMU2_GyroX  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 16 | IMU2_GyroY  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 17 | IMU2_GyroZ  | i16 | (configured) | dps | gyro_range_dps / 32768 | 0 |
| 18 | WheelFront     | u32 | 0 (event) | pulse | 1.0 | 0 |
| 19 | WheelRear      | u32 | 0 (event) | pulse | 1.0 | 0 |
| 20 | PressureFront  | u16 | 100 | bar | from config | from config |
| 21 | PressureRear   | u16 | 100 | bar | from config | from config |

Scale and offset values in the table are resolved per-axis at session start from the active config and written verbatim into the registry entry. The parser treats them as opaque floats and applies `physical = stored × scale + offset` without reference to any config.

Disabled IMU axes (per the channel mask in §5.3) have no registry entry — the registry count reflects only axes that are enabled and recorded. The channel mask in §5.3 still drives stride decoding inside `IMU_SAMPLE` (0x01) records; the registry defines what each value means.

In the Scale column, `accel_range_g` and `gyro_range_dps` refer to the per-IMU resolved values from §8 — per-IMU sub-block value if present, else the top-level default.

**BLE Heart Rate Monitor (added when `heart_rate_monitor.enabled` in §8):**
| ID | Name | Type | Rate | Units | Scale | Offset |
|----|------|------|------|-------|-------|--------|
| 22 | HR_BPM | u8 | 1 | bpm | 1.0 | 0.0 |
| 23 | HR_RR | u16 | 0 (event) | ms | 1000/1024 | 0.0 |

**Future sensors (no format change needed):**
| ID | Name | Type | Rate | Units | Scale | Offset |
|----|------|------|------|-------|-------|--------|
| 24+ | anything | any | any | any | TBD | TBD |

### 5.3 Record Types

All records share a common 3-byte framing header:

```
[type:u8][payload_len:u16][payload:N bytes]
```

`payload_len` is the byte count of the payload only (does not include the 3-byte header). This enables forward-compatible skipping: on an unknown `type`, read `payload_len` and advance that many bytes, then continue parsing.

| Tag | Name | Payload description |
|-----|------|---------------------|
| 0x01 | IMU_SAMPLE | Raw int16 LSB — variable stride per IMU channel mask |
| 0x02 | GPS_FIX | Fixed-width parsed GPS fix |
| 0x03 | CHANNEL_SAMPLE | Generic — any channel in registry |
| 0xFF | SESSION_END | Empty payload (payload_len = 0) |

**SESSION_END semantics.** Firmware writes `0xFF` with `payload_len = 0` and flushes the file when:
1. The companion app sends `CMD_STOP_LOGGING` over BLE (§7.2).
2. The user presses the stop button.
3. Battery voltage drops below the soft-cutoff threshold (§10.1).

On a hard power loss with no SESSION_END, every record up to the last periodic fsync survives a normal read: the firmware commits the file's directory-entry **size** — not just its data clusters — at the ~1 Hz flush cadence (§10.2), so even without a clean close the file is parseable up to that point. It carries no SESSION_END marker, so the app treats it as an "interrupted" session and surfaces a warning while loading it normally. Samples written in the final ≤1 s between the last fsync and the cut reach the card's clusters but fall outside the committed size — a normal read does not see them; salvaging them needs a raw-device scan (`idl-rs recover`).

### 5.4 IMU Channel Mask (for 0x01 records only)

| Bits | Channels |
|------|---------|
| 0–5 | IMU0 accel XYZ, gyro XYZ |
| 6–11 | IMU1 same |
| 12–17 | IMU2 same |
| 18–31 | Reserved |

### 5.5 IMU_SAMPLE Record (0x01)

Variable stride — only enabled axes are written. Parser computes payload size from the IMU channel mask once at session load.

Framing: `[0x01][payload_len:u16][payload]`

| Field | Type | Bytes | Present when |
|-------|------|-------|-------------|
| imu_index | u8 | 1 | always |
| timestamp_us | i64 | 8 | always |
| accel_x | i16 | 2 | mask bit 0/6/12 |
| accel_y | i16 | 2 | mask bit 1/7/13 |
| accel_z | i16 | 2 | mask bit 2/8/14 |
| gyro_x | i16 | 2 | mask bit 3/9/15 |
| gyro_y | i16 | 2 | mask bit 4/10/16 |
| gyro_z | i16 | 2 | mask bit 5/11/17 |

`timestamp_us` is `esp_timer_get_time()` microseconds from device boot. Firmware reads the IMU FIFO in bursts and assigns per-sample timestamps walking back from the read instant at the nominal ODR cadence: for N samples drained at `t_read`, sample `i` (0 = oldest) is stamped `t_read - (N - 1 - i) * (1_000_000 / ODR)`. The device clock is anchored to wall-clock time by `gps_epoch_ms` carried in §5.6 GPS_FIX records.

Minimum payload: 9 bytes (`imu_index` + `timestamp_us`, no axes enabled).
Maximum payload: 21 bytes (`imu_index` + `timestamp_us` + 6 axes).

**Drop detection.** A dropped sample inside the FIFO is visible app-side as a gap larger than `1 / ODR` between consecutive `timestamp_us` values on the same `imu_index`. No separate "drop" record is emitted; firmware logs FIFO overruns to the serial / BLE status string for debugging but does not write them to the file. The parser reconciles these gaps onto the nominal grid — linear-filling the dropped samples and recording each run in the channel's gap list — so all IMU channels stay equal-length and time-aligned (C1 §3).

**App-side channel names** (produced by the engine's parser):

| imu_index | Channel names (axis order: AccelX, AccelY, AccelZ, GyroX, GyroY, GyroZ) |
|-----------|--------------------------------------------------------------------------|
| 0 | `IMU0_AccelX` `IMU0_AccelY` `IMU0_AccelZ` `IMU0_GyroX` `IMU0_GyroY` `IMU0_GyroZ` |
| 1 | `IMU1_AccelX` … `IMU1_GyroZ` |
| 2 | `IMU2_AccelX` … `IMU2_GyroZ` |

Stored values are raw `i16`. The parser scales each axis using its registry entry's `scale` and `offset` fields: `physical = stored × scale + offset`. The channel mask defines which axes are present in the payload and in what order; the registry entry for each axis name defines what the raw value means. The rest of the engine receives already-scaled physical values.

### 5.6 GPS_FIX Record (0x02)

Framing: `[0x02][payload_len:u16][payload]` — payload is always 32 bytes.

| Field | Type | Bytes | Notes |
|-------|------|-------|-------|
| gps_epoch_ms | i64 | 8 | UTC ms from the GPS receiver |
| device_timestamp_us | i64 | 8 | `esp_timer_get_time()` at fix arrival |
| latitude | i32 | 4 | deg × 1e7 |
| longitude | i32 | 4 | deg × 1e7 |
| altitude | i16 | 2 | m × 10 |
| speed | u16 | 2 | km/h × 100 |
| heading | u16 | 2 | deg × 100 |
| fix_quality | u8 | 1 | 0=none 1=GPS 2=DGPS |
| satellites | u8 | 1 | count |

**Wall-clock anchor.** `gps_epoch_ms` and `device_timestamp_us` together anchor the device's monotonic `esp_timer` clock to UTC. Records that precede the first fix carry `gps_epoch_ms = 0`. When the header `Session start UTC` (§5.1) is 0, the app back-fills the session's start as the wall clock at the recording's **first sample**, from the first non-zero fix:

```
session_start_utc_ms = gps_epoch_ms − (device_timestamp_us − first_sample_device_timestamp_us) / 1000
```

Per-sample times are zeroed at that first sample (C1 §3), so each sample's absolute wall time is `session_start_utc_ms + sample_time`. (`first_sample_device_timestamp_us` is the earliest record timestamp in the file; `device_timestamp_us` is monotonic since device boot, not since the recording, so the offset to the first sample — not the raw device timestamp — is what places the start at recording time rather than boot.)

### 5.7 CHANNEL_SAMPLE Record (0x03)
Generic record for all non-IMU, non-GPS channels. Value width determined by `data_type` in registry.

Framing: `[0x03][payload_len:u16][payload]`

| Field | Type | Bytes | Notes |
|-------|------|-------|-------|
| channel_id | u8 | 1 | matches registry entry |
| timestamp_us | i64 | 8 | µs since boot |
| value | N bytes | 1–8 | per registry data_type |

**App-side channel names** (produced by the `idl-rs` engine for GPS_FIX records):

| Channel | Source field | Storage |
|---------|-------------|---------|
| `GPS_EpochMs` | `gps_epoch_ms` | raw `i64` ms |
| `GPS_Latitude` | `latitude` | raw `i32` (deg × 1e7) |
| `GPS_Longitude` | `longitude` | raw `i32` (deg × 1e7) |
| `GPS_Altitude` | `altitude` | raw `i16` (m × 10) |
| `GPS_SpeedKmh` | `speed` | `i32`, engine scale **0.01** → physical km/h |
| `GPS_Heading` | `heading` | raw `u16` (deg × 100) |
| `GPS_FixQuality` | `fix_quality` | raw `u8` |
| `GPS_Satellites` | `satellites` | raw `u8` |

Values are stored as raw wire integers in the on-disk record. Registry-defined `CHANNEL_SAMPLE` channels are returned with `physical = stored × scale + offset` from the channel's registry entry (§5.2). The GPS_FIX-derived channels above carry no registry entry. **`GPS_SpeedKmh` is the one exception that is engine-scaled**: the firmware logs km/h × 100, and the engine stores the raw `i32` with a `0.01` scale so `materialize()` yields **physical km/h** — every consumer (`Distance` synthesis, math, FIT export, colour-by) reads physical speed directly, none divides. The remaining GPS_FIX channels are returned **raw**; consumers that need physical units divide by the documented factor (e.g. `GPS_Latitude` ÷ 1e7, `GPS_Altitude` ÷ 10, `GPS_Heading` ÷ 100).

**Wheel pulse example** (channel_id=18, data_type=u32):
- `value` = monotonic pulse counter (rollover detectable)
- `sample_rate_hz` = 0 (event-driven, one record per pulse)

**Heart rate example** (channel_id=22, data_type=u8):
- `value` = BPM from BLE heart rate monitor
- `sample_rate_hz` = 1

**RR-interval example** (channel_id=23, data_type=u16):
- `value` = raw 1/1024-second ticks per beat-to-beat interval
- `sample_rate_hz` = 0 (one record per heartbeat, back-derived timestamps)
- Parser converts to ms via `physical = stored × 1000/1024 + 0.0`

---

## 6. WiFi Protocol

ESP32 runs as AP. Phone connects directly, no router.

| Parameter | Value |
|-----------|-------|
| SSID | `IDL0-XXXX` where `XXXX` = uppercase hex of MAC bytes 4–5. See §3.6. |
| Password | `datalogger123` (one shared password; a per-device one is open, TASKS.md) |
| Device IP | `192.168.4.1` |
| Protocol | HTTP/1.1 |

### 6.1 Endpoints

| Endpoint | Method | Response | Notes |
|----------|--------|----------|-------|
| `/ping` | GET | JSON object | Status + identity. See below. Handler is allocation-light and never touches the SD card. |
| `/handoff` | POST | 200 | App acknowledges the HTTP link is up; firmware then drops BLE (disconnects + stops advertising). Idempotent. See §10.4. |
| `/wifi_off` | POST | 200 | Exits WiFi mode. Response flushes (~500 ms delay), then AP tears down and BLE advertising resumes. The normal WiFi-exit path once BLE is off. |
| `/record` | POST | 200 | Exits WiFi mode and starts a session, as the button does in WiFi mode: Record for a handed-off app. Body `ok`, or `already recording`. |
| `/power_off` | POST | 200 | The `CMD_POWER_OFF` shutdown (§7.2) for a handed-off app; runs ~300 ms after the response. |
| `/files` | GET | JSON array | `[{"name":"...", "size":N, "session_id":"<32-hex>"}]` — `session_id` is the 16-byte header UUID as 32 lowercase hex chars (no dashes), read from each file; omitted only if the header is unreadable. The app diffs it against the library to mark files NEW vs in-library by session id. |
| `/download?file=<name>` | GET | binary stream | `<name>` is the file's name exactly as `/files` lists it, percent-encoded . `Range: bytes=START[-END]` supported (`206` + `Content-Range`). The app resumes interrupted downloads from the received offset — safe because session files are immutable after recording. |
| `/delete?file=<name>` | GET | 200/error | `<name>` as for `/download`. |
| `/config` | POST | 200/error | Push `idl0_config.json`. **On success the device reboots** (`esp_restart`, ~500 ms after the `200`) to apply the new config in full — it is read at boot only (HRM enable/address, IMU ODR/ranges). The GPS module is UART-only with no power-enable GPIO, so its fix survives the SoC reset. The app re-establishes the BLE link after the push; the device boots back into idle mode. |
| `/ota` | POST | 200/error | OTA firmware update — see below |

`/ota` request body is the raw firmware image (`Content-Type: application/octet-stream`). `Content-Length` SHOULD be set; if present, the device rejects a short upload (HTTP 400) so a truncated stream never reaches validation. The device streams the bytes into the inactive OTA partition, then validates the image's embedded SHA-256 via `esp_ota_end()`:
- **200** with body `ok\n` — image valid; the device reboots ~500 ms after the response. A `SocketException` on the immediately-following request is expected.
- **400 `image validation failed`** — SHA-256 mismatch (corrupt upload). Device keeps running the previous image.
- **400 `short upload`** — `Content-Length` set but fewer bytes received.
- **500 …** — receive or flash-write failure. Device keeps running the previous image.

The new image boots in pending-verify state. The app commits it with `CMD_OTA_CONFIRM` (§7.2); without that confirmation, the next reboot rolls back. See §4.6.

**`/ping` payload.** The WiFi-mode status feed and identity check:

```json
{
  "device": "IDL0-A3F2",
  "fw": "1.4.0",
  "proto": 1,
  "battery": 87,
  "sd": "OK",
  "mode": "wifi",
  "ble": "on"
}
```

`device` is `idl0_device_name()` — the app verifies it against the expected
device before trusting the link (every IDL0 AP shares `192.168.4.1`).
`proto` is the WiFi control-protocol version (currently 1); on a major
mismatch the app refuses operations and surfaces a firmware-update prompt.
`ble` is `on` until `/handoff`, `off` after. The remaining fields mirror the
§7.3 status characteristic: once BLE drops, `/ping` **is** the status feed
(§7.3). Unknown fields are ignored by the app, so the set may grow. The §7.3
additions (`LoggingElapsed`, `BatteryRaw`, `SDFreeMiB`, `GPSFix`, `GPSSats`,
`GPSHDOP`, `IMU0`, `IMU1`, `IMU2`) carry the same names and the same presence
rules — additive only, raw integer or fixed token, absent means unknown never
zero — over `/ping` as over the BLE status characteristic; the device does
not rename or reshape them for the HTTP path.

### 6.2 App ↔ Device Link Management

**Android network binding.** Android 10+ routes HTTP to the default
(cellular) network when a WiFi AP has no internet. The app requests the
device AP with `WifiNetworkSpecifier` through the Android `DevicePlugin`,
a pure sensor/actuator: commands `request(ssid,
password)` / `release()` (immediate return, no timers, no policy) plus an
event stream (`available` / `lost` / `unavailable`). The network request
stays registered for the whole linked period; `onUnavailable` and `release`
both unregister, and the network↔SSID association is keyed so switching
devices never reuses a stale network. Android 11+ stores the user's AP
approval, so repeat requests auto-connect with no dialog; on Android 10 a
re-request may re-prompt, so unattended relink attempts are capped there
(one automatic retry, then a manual Retry).

**Per-socket routing (loopback proxy).** The process is never globally
bound to the AP (`bindProcessToNetwork` is not used). While the AP network
is available, the plugin runs a minimal TCP forwarder: `127.0.0.1:<ephemeral
port>` ↔ a `Network.socketFactory` socket ↔ `192.168.4.1:80`. The port is
delivered in the `available` event and the app's device base URL becomes
`http://127.0.0.1:<port>`. Internet traffic flows normally during transfers. On every
other platform the app talks to `192.168.4.1` directly and the user joins the AP in system settings.

**One owner per logger.** `crates/idl1-bridge/src/link.rs` holds the Bluetooth
link to each paired logger and keeps it connected: it retries every 500 ms for
the first 30 s, then every 5 s, gives a connect 10 s, and treats 6 s of status
silence as a lost link. A device command that needs WiFi borrows the link (for
at most 20 minutes), sends `CMD_WIFI_ON`, joins the AP, checks `/ping` names
the expected `device` (never talk to the wrong logger), sends `POST /handoff`,
does its work, and ends with `POST /wifi_off`. A transfer with no bytes for
20 s has stalled.

**Transport crate.** (Cited in code as §14a and §14b.) `idl1-transport` has two
traits, `BleTransport` and `WifiTransport`; the config JSON is opaque to it.

- Config chunks are MTU − 3 bytes, or 20 when the MTU is unknown.
- A download resumes with `Range` and trusts only a `206` with a matching
  `Content-Range`; one file downloads at a time.
- On Windows the ACK byte (§7.2) never reaches the app: `btleplug` reports a
  refused write without its ATT code. Android reports the raw status. So the
  result of a control command is judged from the status that follows, not from
  the write.
- On Android, Bluetooth goes through one serialised GATT queue with a 10 s
  timeout per operation. The Kotlin plugin holds no policy; the Rust side is
  `crates/idl1-bridge/src/mobile`. The loopback proxy listens on `127.0.0.1`
  only and allows 2500 ms to connect. The phone can join one logger's WiFi at a
  time.

### 6.3 Firmware updates

Releases come from the GitHub repository named in the `firmware_repo` setting
(empty turns this off), fetched only when the user opens the Firmware section
or presses "Check now". The git tag is the version: CI builds it into the image,
so it equals the status `Firmware:` line and `/ping` `fw`. Assets are
`idl1-firmware-<semver>.bin` and `idl1-firmware-<semver>.bin.sha256`. An update
is offered only when the hosted version is strictly newer.

After the push (§6.1 `/ota`) the logger reboots. The app sends
`CMD_OTA_CONFIRM` by itself only when the logger returns reporting the pushed
version with `OTA: PENDING_VERIFY`. A `.bin` the user picked by hand has no
known version, so it waits for the user to confirm.

---

## 7. BLE Protocol

### 7.1 GATT

| Characteristic | UUID | Type |
|----------------|------|------|
| Service | `000000FF-0000-1000-8000-00805F9B34FB` | — |
| IMU Data | `0000FF01-0000-1000-8000-00805F9B34FB` | Notify (disabled in v2) |
| GPS Data | `0000FF02-0000-1000-8000-00805F9B34FB` | Notify (disabled in v2) |
| Control | `0000FF03-0000-1000-8000-00805F9B34FB` | Write with Response |
| Status | `0000FF04-0000-1000-8000-00805F9B34FB` | Notify |
| Config RX | `0000FF05-0000-1000-8000-00805F9B34FB` | Write with Response |
| Config TX | `0000FF06-0000-1000-8000-00805F9B34FB` | Read |

Control characteristic uses **Write with Response** — app waits for GATT ACK before the command call returns. Firmware must acknowledge.

### 7.2 Control Commands (single byte write)

| Byte | Command |
|------|---------|
| 0x01 | CMD_WIFI_ON |
| 0x02 | CMD_WIFI_OFF |
| 0x03 | CMD_START_LOGGING |
| 0x04 | CMD_STOP_LOGGING |
| 0x05 | CMD_CALIBRATE_IMU |
| 0x06 | CMD_OTA_CONFIRM |
| 0x07 | CMD_CONFIG_BEGIN |
| 0x08 | CMD_CONFIG_COMMIT |
| 0x09 | CMD_CONFIG_READ_BEGIN |
| 0x0A | CMD_FILES_READ_BEGIN |
| 0x0B | CMD_POWER_OFF |
| 0x0C | CMD_KEEPALIVE |

**Link liveness.** A phone whose app has died can
keep the Bluetooth link up at the radio level indefinitely (seen 2026-10-21:
the logger held a dead phone's link and stopped advertising, so nothing else
could find it). So the app proves it is there:

- The app writes `CMD_KEEPALIVE` (0x0C) to Control every **5 s** while its
  link is in use. The logger acks `0x00` and does nothing else.
- A connection that has sent at least one `CMD_KEEPALIVE` is **armed**. An
  armed connection that sends nothing at all — no write, no read, on any
  characteristic — for **15 s** is dropped by the logger
  (`BLE_ERR_REM_USER_CONN_TERM`), which then advertises again.
- A connection that never sends `CMD_KEEPALIVE` (an app from before
  2026-10-21) is never dropped this way, so old apps keep working.
- While WiFi mode is on, every connection counts as alive: the app lends its
  link to the transfer and sends no keepalives, and the §10.4 handoff ends
  the link anyway.
- Firmware from before 2026-10-21 rejects the byte (an ATT error); the app
  ignores the result of every keepalive write.

**Two phones.** The logger accepts **two** phone
connections at once (plus its heart-rate monitor as central), so one stuck
link can't lock everyone out. While a phone slot is free it keeps
advertising (slow, §7.1 cadence), and fast again after any disconnect.
Status notifies go to every connected phone; commands are accepted from
either. The config RX/TX buffers stay single: a disconnect of either phone
discards them, as before.

`CMD_POWER_OFF` (0x0B) is the long-press shutdown from the app: the logger acks, then stops and closes any session, turns the switched rail off and deep-sleeps until its button is pressed. The link drops as it goes; there is no status transition to wait for.

`CMD_OTA_CONFIRM` (0x06) commits the currently-running image after an OTA. After an `/ota` POST and the subsequent reboot, the new image runs in pending-verify state — the status characteristic includes an `OTA: PENDING_VERIFY` line (§7.3). The app must send `CMD_OTA_CONFIRM` to cancel the pending rollback; if the device reboots before the confirmation, the bootloader switches back to the previous slot. Sending the command in any other state is a no-op.

**Config push over BLE.** `idl0_config.json` is pushed over BLE — no WiFi changeover. The app:

1. writes `CMD_CONFIG_BEGIN` (0x07) to Control, opening an 8 KB reassembly buffer on the device;
2. streams the JSON to the **Config RX** characteristic (FF05) in MTU-sized chunks (each a Write with Response);
3. writes `CMD_CONFIG_COMMIT` (0x08) to Control.

On COMMIT the firmware validates the reassembled bytes as JSON and atomically writes them to `idl0_config.json` (temp-file + rename), then reboots ~500 ms later to apply (config is read at boot only, §4.2). The app re-establishes BLE after the reboot and lands back in idle mode. BEGIN/COMMIT and the FF05 writes carry the §7.2 ACK protocol: a chunk that would exceed 8 KB, a COMMIT with no buffered data, malformed JSON, or an SD write error are rejected (`0x80`/`0x81`) and no partial config is persisted. A BLE disconnect mid-transfer discards the buffer. This shares one validate+atomic-write path with the WiFi `POST /config` handler (§6.1), which remains available as a fallback.

**Config read-back over BLE.** `CMD_CONFIG_READ_BEGIN` (0x09) snapshots the live `idl0_config.json` into a device-side buffer and resets a cursor; the app then reads the **Config TX** characteristic (FF06) repeatedly — each read returns the next ≤200-byte chunk and advances the cursor — until an **empty read** signals EOF. The app reassembles and `jsonDecode`s the bytes. READ_BEGIN returns `0x81` if no config file exists. The snapshot is discarded on disconnect. The app uses this to **verify a push**: after the reboot+reconnect it pulls the config back and compares it (compact JSON) to what it sent; a mismatch (or read-back unsupported on older firmware) is surfaced to the user but never silently treated as success.

**Recent sessions over BLE.** `CMD_FILES_READ_BEGIN`
(0x0A) lets the app see whether the logger holds sessions the library lacks
without entering WiFi mode. It snapshots a list of the **10 newest** files in
`/sessions/` into the same read-back buffer `CMD_CONFIG_READ_BEGIN` uses, and
the app reads it from **Config TX** (FF06) exactly as for the config: next
≤200-byte chunk per read, empty read = EOF. Whichever `*_READ_BEGIN` came last
owns the buffer. The payload is compact JSON:

```json
{"total": 37, "files": [{"name": "2026-10-14_15-02-11.idl0", "size": 48211340, "session_id": "0123456789abcdef0123456789abcdef"}]}
```

- `total` (u32): every file in `/sessions/`, so the app can say how many
  older files it did not list.
- `files`: at most 10 entries, newest first. "Newest" is file names sorted
  in **descending byte order**: dated names (`YYYY-MM-DD_HH-MM-SS.idl0`,
  §10.2) sort chronologically, and an undated `tmp_<boot_ms>.idl0` sorts
  ahead of every dated name. Each entry has the same fields and meaning as
  one element of WiFi `GET /files` (§6.1); `session_id` is omitted when the
  header can't be read.
- Ten is a fixed firmware constant (`IDL0_FILES_READ_MAX`). Anything older
  than the tenth newest file is assumed to be already imported or
  deliberately ignored; the full list stays available over WiFi `/files`.
- Holds the same mutex as the config commands: refused with
  `IDL0_ACK_MUTEX_REFUSED` (`0x03`) while a session is running, because it
  reads the SD card. Returns `IDL0_ACK_BUSY` (`0x80`) if the snapshot can't
  be allocated; an empty `/sessions/` gives `{"total": 0, "files": []}`.
- Firmware without the command answers `0x82`
  (`IDL0_ACK_NOT_IMPLEMENTED`) or rejects the byte; the app then falls back
  to listing over WiFi.

The app's new-sessions check uses this first and switches the logger to WiFi
only to download.

**ACK protocol.** Every write to the Control characteristic (FF03)
returns an ATT result code as the GATT write response:

| Code | Meaning |
|------|---------|
| `0x00` | Success — command accepted and dispatched |
| `0x03` | `WRITE_NOT_PERMITTED` — mutex or precondition refusal |
| `0x80` | `IDL0_ACK_BUSY` (reserved) |
| `0x81` | `IDL0_ACK_PRECONDITION` (reserved) |
| `0x82` | `IDL0_ACK_NOT_IMPLEMENTED` (reserved) |

Acceptance (0x00) does NOT mean the work completed — only that the
firmware accepted the command and will execute it. The corresponding
FF04 status notify carrying the new state is the completion signal.

**Mutex.** `CMD_WIFI_ON` and `CMD_START_LOGGING` are mutually
exclusive. The firmware returns `0x03` (and refuses to act) when:

- `CMD_WIFI_ON` is issued while a session is running.
- `CMD_START_LOGGING` is issued while SoftAP is up.

Mode changes are automatic — recording from the Device hero's
record button, WiFi driven on demand by download and firmware update — so the
app never lets the user request a mutex-violating transition directly.

In WiFi mode, BLE control is available only until the §10.4 radio
handoff: after `POST /handoff` the phone link drops and control moves
to HTTP (`/wifi_off` exits the mode). `CMD_WIFI_OFF` over BLE remains
the abort path for a WiFi entry that never achieved an HTTP link.

### 7.3 Status Characteristic
UTF-8, newline-delimited. Parse case-insensitively. Unknown lines are ignored, so the set may grow without breaking older parsers.
```
WiFi: ON|OFF
Logging: RUNNING|STOPPED
LoggingElapsed: N       (seconds since Logging: RUNNING started; present only then)
Battery: N%
BatteryRaw: N            (unscaled battery ADC count; always present — see below)
BatteryMv: N             (IDL1: calibrated cell voltage after the divider, mV; preferred over BatteryRaw; absent when the read fails)
SD: OK|FULL|ERROR|ABSENT
SDFreeMiB: N             (free space on the card, MiB; present for SD: OK|FULL only)
GPS: FIX|NOFIX|ABSENT
GPSFix: 0|1|2|3          (NMEA GGA fix quality, raw; present when GPS is not ABSENT)
GPSSats: N               (satellites used, GGA field 7; present when GPS is not ABSENT)
GPSHDOP: N               (HDOP × 100, GGA field 8 scaled; present when GPSFix ≥ 1; optional)
GPSConfig: OK|NO_RESPONSE|BAUD_FAILED|NAK|NO_ACK|NOT_RUN   (IDL1: boot-time module setup result; present when GPS is not ABSENT)
GPSRate: N               (IDL1: navigation rate the module acknowledged, Hz; present when GPS is not ABSENT)
IMU: OK|PARTIAL|ERROR|ABSENT
IMU0: OK|ERROR|ABSENT|OFF
IMU1: OK|ERROR|ABSENT|OFF
IMU2: OK|ERROR|ABSENT|OFF
Firmware: <semver>      (running image version, e.g. 1.5.0)
OTA: PENDING_VERIFY     (present only while the running image is awaiting CMD_OTA_CONFIRM — see §7.2)
HR:         ABSENT | SEARCHING | CONNECTED N | NO_CONTACT N | SUSPENDED
HR_Battery: N%
```
`SD` reflects mount + free-space state. `GPS` reflects fix acquisition. `IMU` is an aggregate across the enabled IMUs — `PARTIAL` means at least one enabled IMU is responding and at least one is not. `Firmware` carries the running image's embedded version (`esp_app_desc_t.version`), the same value `/ping` reports as `fw`; the app uses it to offer over-the-air updates (§6.3). `OTA` is absent in the common case; it appears only between an OTA-installed reboot and the app's `CMD_OTA_CONFIRM`.

**Additive fields.** These lines were added after the characteristic's original definition
above; the "unknown lines are ignored" rule at the top of this section is why
they are safe to add without breaking older parsers. All of them are raw
unsigned decimals or fixed tokens — no units in the text, no floats, no
percent arithmetic on the device; the app does the scaling. **An absent line
means "unknown," never zero.**

`LoggingElapsed` is elapsed seconds since the current logging session
started, device-monotonic (`esp_timer`), present only while
`Logging: RUNNING` (the device clock is not wall-clock-anchored until
first GPS fix, so an elapsed counter is used instead of a start timestamp).
When the line is absent, the app falls back to client-observed elapsed time,
rendered dimmed per the staleness rule below. `BatteryRaw` is the unscaled
battery ADC count (whatever the pin/ADC returns), always present; `Battery:
N%` is **deprecated**: it stays one firmware revision for old parsers and is
then removed, because a percentage is exactly the on-device arithmetic this
section's rule forbids — the device cannot know the pack chemistry, the
board revision's divider, or the app's own curve. The app scales
`BatteryRaw` itself (scale/offset live in the app, per board revision) and
prefers it whenever both are present. `SDFreeMiB` is free space on the mounted card in MiB, present when
`SD: OK` or `SD: FULL`, absent for `ERROR`/`ABSENT`. `GPSFix` is the raw NMEA
GGA fix-quality field (0 none, 1 GPS, 2 DGPS, 3 PPS or better), present
whenever `GPS` is not `ABSENT`. `GPSSats` is satellites used in the solution
(GGA field 7), present under the same condition, `0` while searching.
`GPSHDOP` is HDOP × 100 (GGA field 8 scaled — e.g. 0.9 → 90), present when
`GPSFix` ≥ 1; optional if the GPS driver does not expose it cheaply.
`GPSConfig` (IDL1) is the outcome of applying the §8 `gps` block at boot
(§3.3): `OK` every setting acknowledged; `NO_RESPONSE` the module answered
at neither 9600 nor 115200 bit/s; `BAUD_FAILED` it was lost while changing
rate; `NAK` it refused a setting; `NO_ACK` it did not acknowledge within
1.1 s; `NOT_RUN` setup has not reached the module. Anything but `OK` means
the module is running on earlier settings, and the app says so on the
Device screen. `GPSRate` is the rate the module acknowledged (1, the
factory rate, when setup failed before setting it).
`IMU0`/`IMU1`/`IMU2` report per-IMU state — `OFF` disabled in the loaded
config, `ABSENT` enabled but not detected on the bus, `ERROR` detected but
failing reads/FIFO — and the aggregate `IMU` line above stays derived from
these three exactly as before. Cadence is unchanged: no new notifications,
these lines ride in the existing status payload, at a cost of ≤ ~90 extra
bytes per notification.

`HR` reflects the HRM central-role state (§7.5). `CONNECTED N` carries the latest BPM. `NO_CONTACT N` means the strap's sensor-contact-detected flag (bits 1–2 of the HR Measurement flags byte) reports no skin contact; BPM continues to stream but is unreliable. `SUSPENDED` means the HRM link has been dropped because WiFi SoftAP is active (§10.4). `HR_Battery` is absent until the first successful battery read on connect; thereafter it stays present (with the last-read value) for the duration of the session.

**Status sources and staleness.** This characteristic is the status feed in
idle and recording modes. In WiFi mode, after the §10.4 radio handoff drops
BLE, the `/ping` heartbeat (§6.1) carries the same fields as JSON. The app
never resets to defaults on link loss: it holds last-known
values with a timestamp and source (`ble` | `ping`), and derives staleness
(no payload from any source within 25 s). Mode derivation reads through
this, so BLE absence during WiFi mode is the designed state, not an error;
only a deliberate user disconnect clears device state. UI renders stale
values dimmed rather than substituting defaults.

### 7.4 Connection Sequence
1. Scan for service UUID `000000FF-...`
2. Connect GATT, negotiate MTU
3. Enable notifications on the Status characteristic (wait for the CCCD descriptor-write ACK). Control is write-only — it has no notifications to enable; just hold its handle for writing.
4. Read initial status

### 7.5 BLE Central Role (Heart Rate Monitor)

The firmware runs NimBLE as both **peripheral** (GATT server for the phone) and **central** (GATT client for an HRM strap) on a single radio. Requires `CONFIG_BT_NIMBLE_ROLE_CENTRAL=y` and `CONFIG_BT_NIMBLE_MAX_CONNECTIONS=2` in `sdkconfig`.

The central role connects to one HRM per session, identified by the 6-byte BLE address stored in `idl0_config.json` `heart_rate_monitor.device_address` (§8). The strap exposes the standard Heart Rate Service (`0x180D`) with the Heart Rate Measurement characteristic (`0x2A37`) and the Battery Service (`0x180F`) with the Battery Level characteristic (`0x2A19`).

The firmware subscribes to `0x2A37` notifications and reads `0x2A19` once on connect. Each notification produces:
- One `HR_BPM` (channel 22) CHANNEL_SAMPLE record, value = BPM from the notification's HR byte.
- N `HR_RR` (channel 23) CHANNEL_SAMPLE records, one per RR interval in the notification payload, with back-derived timestamps walking from the notification arrival time.

**WiFi coexistence.** The ESP32-C6 RF coexistence table marks SoftAP + BLE as "C1 — unstable." The firmware drops the HRM connection when WiFi turns on (file transfer / OTA / config push) and reconnects when WiFi turns off. See §10.4.

### 7.6 IMU Calibration

`CMD_CALIBRATE_IMU` (0x05) puts the device into **calibration mode** — a non-logging mode. The device runs a self-contained routine: it captures a static-hold sample window, then computes per-IMU bias offsets and the 3×3 orientation matrix on-device (permitted outside the logging path — see §1). It does **not** stream raw IMU data over BLE.

The result — per-IMU bias `[ax, ay, az, gx, gy, gz]` and the orientation matrix — is delivered to the app over BLE as a compact, fixed-size payload (one packet or a short bounded set; the exact characteristic is pinned when the calibration flow is implemented). The app writes the values into the bike's `idl0_config.json` (§8 `bias` / `orientation` fields), so calibration is stored per bike profile and travels with that bike's config.

The firmware never *applies* calibration — it writes raw int16 LSB values into the log (§5.5). The parser converts raw values to physical units using the per-channel scale/offset stored in the channel registry (§5.2). The app then applies bias correction and orientation rotation in the Rust processing layer, matching log to config via the header `config_crc32` (§5.1).

---

## 8. Configuration Schema

**File:** `idl0_config.json` on SD card root. Pushed manually by user after review — never pushed automatically.

```json
{
  "config_version": 1,
  "device_id": "XXXXXXXXXXXX",
  "bike_profile": {
    "name": "Trek Session 2024",
    "default_rider": "Rider Name"
  },
  "imu": {
    "sample_rate_hz": 833,
    "accel_range_g": 32,
    "gyro_range_dps": 2000,
    "low_power_mode": false,
    "high_performance_mode": true,
    "imu0": {
      "enabled": true,
      "accel_range_g": 32,
      "gyro_range_dps": 2000,
      "channels": { "accel_x": true, "accel_y": true, "accel_z": true,
                    "gyro_x": true, "gyro_y": true, "gyro_z": true }
    },
    "imu1": {
      "enabled": true,
      "accel_range_g": 16,
      "gyro_range_dps": 500,
      "channels": { "accel_x": true, "accel_y": true, "accel_z": true,
                    "gyro_x": true, "gyro_y": true, "gyro_z": true }
    },
    "imu2": {
      "enabled": true,
      "accel_range_g": 16,
      "gyro_range_dps": 500,
      "channels": { "accel_x": true, "accel_y": true, "accel_z": true,
                    "gyro_x": true, "gyro_y": true, "gyro_z": true }
    },
    "orientation": {
      "imu0_rotation_matrix": [[1,0,0],[0,1,0],[0,0,1]],
      "imu1_rotation_matrix": [[1,0,0],[0,1,0],[0,0,1]],
      "imu2_rotation_matrix": [[1,0,0],[0,1,0],[0,0,1]]
    },
    "bias": {
      "imu0": [0,0,0,0,0,0],
      "imu1": [0,0,0,0,0,0],
      "imu2": [0,0,0,0,0,0]
    }
  },
  "gps": {
    "sample_rate_hz": 4,
    "dynamic_model": "automotive",
    "nmea_sentences": ["GGA", "RMC"],
    "sbas_enabled": true
  },
  "analog": {
    "sample_rate_hz": 100,
    "channels": []
  },
  "digital": {
    "channels": []
  },
  "wheel_speed": {
    "front": { "enabled": false, "points_per_revolution": 12, "wheel_circumference_mm": 2300 },
    "rear":  { "enabled": false, "points_per_revolution": 12, "wheel_circumference_mm": 2300 }
  },
  "heart_rate_monitor": {
    "enabled": true,
    "device_address": "AA:BB:CC:DD:EE:FF",
    "device_name": "Polar H10 12345678"
  }
}
```

**Heart rate monitor.** `device_address` is the 6-byte BLE public address, colon-separated uppercase hex. `device_name` is informational (preserved across pushes, used as the UI label). `enabled: false` retains the saved address but suppresses connection. Omitting the block is equivalent to `enabled: false`. The firmware adds channels 22 (`HR_BPM`) and 23 (`HR_RR`) to the per-session channel registry only when `enabled` is true (§5.2).

**Bike profile.** The `bike_profile` block carries only user-facing metadata — `name` (also written into `SessionMetadata.bike` for matching across the app) and `default_rider`. The presence of IMU1/IMU2 is derived from `imu.imu1.enabled` and `imu.imu2.enabled`, not from a separate `imu_count` or `type` field.

**Analog channels.** Each element of `analog.channels` is:

```json
{ "key": "strain_left", "label": "Strain Left",
  "adc_pin": 4, "units": "kN",
  "scale": 0.0123, "offset": -1.5, "enabled": true }
```

No default entries — users add channels via the Device tab as they wire up sensors. The firmware iterates the array at session start to configure ADC channels dynamically. `analog.sample_rate_hz` is shared across all analog channels (the ADC scheduler round-robins between configured pins). Per-channel rate overrides are forward-compatible but not yet implemented.

**Digital channels.** Each element of `digital.channels` is:

```json
{ "key": "marker_btn", "label": "Marker", "kind": "marker",
  "gpio_pin": 21, "active_low": true, "debounce_ms": 20, "enabled": true }
```

`kind` is one of `marker` (event-driven push button — one CHANNEL_SAMPLE per debounced press, value = monotonic press counter), `level` (low-rate sampled binary state, u8 at 50 Hz), or `pwm` (frequency / duty measurement, u32 at 50 Hz). Spec 1 ships `marker` in the app's `+ Add channel…` picker; `level` and `pwm` are reserved in the schema but not yet exposed.

**Wheel speed defaults.** Both `front.enabled` and `rear.enabled` default to `false` — wheel-pulse counters require a Hall-effect sensor that not every bike has wired. Users enable per slot via the Device tab.

**Per-IMU range resolution.** Each `imu.imu0`, `imu.imu1`, and `imu.imu2` sub-block carries its own `accel_range_g` and `gyro_range_dps`. The top-level `imu.accel_range_g` and `imu.gyro_range_dps` fields (shown above) act as defaults: the firmware seeds all three IMU slots from those values, then applies any per-IMU overrides. A config file that omits the per-IMU sub-blocks entirely is valid — all three IMUs inherit the top-level range. The resolved per-axis values are written verbatim into the channel registry entry (§5.2) at session start; the parser uses those registry values without further reference to the config.

**Per-IMU channel mask.** `channels` is a bitfield on the wire — a device can and does record a file where an enabled IMU has fewer than all six axis channels set, and the parser must go on reading such files forever. The companion app, however, only ever *writes* an all-or-nothing mask: enabling an IMU enables all six of its channels, because a partial mask loses channels that can't be re-ridden. That policy lives in the app (`validateConfig`, below), not on the wire — this schema and the firmware place no constraint on which channel bits are set together.

**Configurable chip options:**

LSM6DSV320X (IDL1, all three IMUs): sample rate 15–7680 Hz (set below), low-g accel range ±2/4/8/16 g, gyro range ±250/500/1000/2000/4000 dps, operating mode via `high_performance_mode`. The chip's separate high-g accelerometer can be recorded on any IMU: the two pods and the frame (off by default), as registry channels 18–26 of the `.idl1` file ([specs/idl1-file-format.md](specs/idl1-file-format.md)). Raw only: any merging with the low-g stream happens in the app at import, never on the logger. Fields:
- `imu.imu0.hg_enabled`, `imu.imu1.hg_enabled`, `imu.imu2.hg_enabled` — bool, absent = `false`. Its own switch per IMU, apart from the IMU's six-channel `enabled`.
- `imu.hg_range_g` — shared by every IMU: 32, 64, 128, 256 or 320 g. Default 64.
- `imu.hg_sample_rate_hz` — shared by every IMU and set apart from `imu.sample_rate_hz`: 480, 960, 1920, 3840 or 7680 Hz (the chip can't run high-g below 480). Default 960, pending a pod I2C bus-capacity test.

LSM6DSO32 (IDL0 only, kept for IDL0 units): sample rate (12.5–1666 Hz), accel range (±4/8/16/32g), gyro range (±125–2000 dps), high-performance vs low-power mode. The app still supports IDL0 loggers (some bikes keep the old hardware): it reads the board from the advertised name (`IDL0-XXXX` → IDL0, anything else → IDL1) and offers and validates the matching chip's value sets; IDL0 pods get no high-g controls.

u-blox MAX-M10S: sample rate (1–10 Hz), dynamic model (portable/pedestrian/automotive/sea/airborne), NMEA sentences (GGA+RMC default), SBAS enable.

**SAM-M10Q (IDL1).** Every field is optional; an absent field leaves the
module's factory value, so a config written before these fields existed
records exactly as before (except the rate, now honoured; a 5 Hz config
from before needs a lower rate or fewer constellations to pass the app). The firmware
rejects an off-range value, logs it, and keeps the default for that field —
never remapped. The app is the gate
for the rate limit below; the firmware applies the rate it is given and
records what the module accepted.

| Field | Type, range | Default (= factory) | Module key |
|---|---|---|---|
| `gps.sample_rate_hz` | integer 1–18 Hz, and at most the limit for `constellations` (table below) | 4 (the limit for the factory constellations; was 5 before 2026-11-03, above that limit) | CFG-RATE-MEAS = round(1000 / rate) ms, CFG-RATE-NAV = 1 |
| `gps.constellations` | array, a non-empty subset of `"GPS"`, `"GALILEO"`, `"BEIDOU"`, `"GLONASS"` | all four | CFG-SIGNAL-GPS_ENA / GAL_ENA / BDS_ENA / GLO_ENA |
| `gps.qzss_enabled` | bool | true | CFG-SIGNAL-QZSS_ENA |
| `gps.sbas_enabled` | bool | true | CFG-SIGNAL-SBAS_ENA |
| `gps.dynamic_model` | `portable`, `stationary`, `pedestrian`, `automotive`, `sea`, `airborne` (<1 g), `airborne_2g`, `airborne_4g` | `portable` | CFG-NAVSPG-DYNMODEL 0, 2, 3, 4, 5, 6, 7, 8 |
| `gps.min_elevation_deg` | integer 0–60 °, satellites lower than this are not used | 5 | CFG-NAVSPG-INFIL_MINELEV |
| `gps.min_cno_dbhz` | integer 0–50 dBHz, weaker signals are not used | 6 | CFG-NAVSPG-INFIL_MINCNO |
| `gps.min_satellites` | integer 1–32, and ≤ `max_satellites` | 3 | CFG-NAVSPG-INFIL_MINSVS |
| `gps.max_satellites` | integer 1–32 | 32 | CFG-NAVSPG-INFIL_MAXSVS |
| `gps.fix_gate_satellites` | integer 0–32; a fix is attempted only when this many satellites are above `fix_gate_cno_dbhz`; 0 = off | 0 | CFG-NAVSPG-INFIL_NCNOTHRS |
| `gps.fix_gate_cno_dbhz` | integer 0–50 dBHz | 0 | CFG-NAVSPG-INFIL_CNOTHRS |
| `gps.pdop_mask` | number 1.0–25.0, one decimal; fixes with a worse position DOP are not output | 25.0 | CFG-NAVSPG-OUTFIL_PDOP (× 10) |
| `gps.position_accuracy_mask_m` | integer 1–100 m; fixes estimated worse than this are not output | 100 | CFG-NAVSPG-OUTFIL_PACC |
| `gps.high_precision_nmea` | bool; more decimal places in NMEA latitude, longitude and altitude (lines may pass NMEA's 82-character limit) | false | CFG-NMEA-HIGHPREC |
| `gps.nmea_sentences` | array of `GGA`, `RMC`, `GLL`, `GSA`, `GSV`, `VTG`, `ZDA`. RMC and GGA are always output (the fix is built from them); the rest reach the UART only and are never logged | `["GGA","RMC"]` | CFG-MSGOUT-NMEA_ID_*_UART1 |

The masks, filters and `stationary` model can stop fixes altogether when
set tight, which looks like a dead GPS; the app keeps them in an advanced
section with a reset-to-defaults control.

**Rate limit by constellations** (data sheet UBX-22013293 Table 1, "Default"
column: ≥98 % fix rate). The app offers rates up to the limit for the chosen
set and refuses a push above it. Turning a constellation off never lowers
the limit, so a set the data sheet does not list gets the four-constellation
figure.

| `constellations` | Max `sample_rate_hz` |
|---|---|
| GPS, GALILEO, BEIDOU, GLONASS | 4 |
| GPS, GALILEO, GLONASS | 6 |
| GPS, GALILEO, BEIDOU | 8 |
| GPS, GALILEO | 10 |
| any single one | 18 |
| any other set | 4 |

Left out on purpose: static hold (CFG-MOT-*), the
odometer and its low-pass speed/heading (CFG-ODO-*) — all alter the data
before the logger sees it, and static hold freezes position in slow
technical sections — and power-save modes (CFG-PM-*), which cut the rate
and accuracy. Interference detection (CFG-ITFM-*) is left out until the
logger reads the UBX message that reports it. The data sheet's "high
performance" rates need a setting the Interface Description does not
document; not offered.

**Valid `sample_rate_hz` values — app UI must expose these discrete options:**

| Config path | Valid values | On invalid value |
|-------------|-------------|-----------------|
| `imu.sample_rate_hz` | IDL1: 15, 30, 60, 120, 240, 480, 960, 1920, 3840, 7680 Hz in every mode (the chip's 7.5 Hz is not representable in the integer field). Default 480. (IDL0: high-perf 12.5–1666, low-power 1.6–208.) | IDL1 firmware rejects the field and keeps its default; never remapped. |
| `gps.sample_rate_hz` | IDL0: integer 1–10 Hz. IDL1: integer 1–18 Hz, at most the SAM-M10Q constellation limit above. | IDL0 firmware clamps. IDL1 firmware rejects off-range and keeps the default; it does not enforce the constellation limit (the app does). |
| `analog.sample_rate_hz` | **Not yet defined.** ADC chip and valid rate set unspecified — define before implementing analog parsing. | — |

**Read-only fields — app preserves on push, never user-edited:**
- `device_id`: 12-char lowercase hex of `esp_efuse_mac_get_default()`. See §3.6.
- `config_version`: App-managed. Increment only for breaking firmware-compatibility changes.

**Compatibility:** Firmware ignores unknown JSON fields. App warns if device firmware is newer than app. Breaking changes increment `config_version`.

**Push transport:** "Push Config" sends `idl0_config.json` over BLE (FF05 + `CMD_CONFIG_BEGIN`/`CMD_CONFIG_COMMIT`, §7.2); the device reboots to apply. Requires idle mode (BLE control is suspended in WiFi mode, §10.4). The WiFi `POST /config` path (§6.1) remains as a fallback.

**App side.** The app parses the config leniently: a malformed field falls back
to its default and is listed as a repair, an off-set value is kept as read and
listed, and unknown keys survive a round trip. A config with an error below is
never pushed; a warning never blocks.

**Validation** (`app/src/routes/pages/Device/config/validate.ts`):

| Path | Severity | Condition |
|---|---|---|
| `imu.sample_rate_hz` | error | not in the IDL1 ODR set |
| `imu.low_power_mode` | warning | `imu.high_performance_mode` also true |
| `imu.accel_range_g` | error | not one of ±2/4/8/16 g |
| `imu.gyro_range_dps` | error | not one of ±250/500/1000/2000/4000 dps |
| `imu.hg_range_g` | error | not one of 32/64/128/256/320 g |
| `imu.hg_sample_rate_hz` | error | not one of 480/960/1920/3840/7680 Hz |
| `imuN.accel_range_g` (N=0,1,2) | error | not one of ±2/4/8/16 g |
| `imuN.gyro_range_dps` (N=0,1,2) | error | not one of ±250/500/1000/2000/4000 dps |
| `imuN.channels` (N=0,1,2) | warning | `imuN.enabled` true and every axis channel false |
| `imuN.channels` (N=0,1,2) | error | `imuN.enabled` true and some but not all six axis channels are true |
| `gps.sample_rate_hz` | error | not an integer |
| `gps.sample_rate_hz` | error | integer but outside 1..10 (IDL0) or 1..18 (IDL1) |
| `gps.sample_rate_hz` | error | IDL1, above the limit for `gps.constellations` |
| `gps.dynamic_model` | error | not one of portable/pedestrian/automotive/sea/airborne (IDL0); IDL1 also stationary/airborne_2g/airborne_4g |
| `gps.constellations` | error | IDL1, empty, or an entry not one of GPS/GALILEO/BEIDOU/GLONASS |
| `gps.min_elevation_deg`, `gps.min_cno_dbhz`, `gps.min_satellites`, `gps.max_satellites`, `gps.fix_gate_satellites`, `gps.fix_gate_cno_dbhz`, `gps.pdop_mask`, `gps.position_accuracy_mask_m` | error | IDL1, outside the field's range |
| `gps.min_satellites` | error | IDL1, greater than `gps.max_satellites` |
| `gps.min_elevation_deg`, `gps.min_cno_dbhz`, `gps.fix_gate_satellites`, `gps.pdop_mask`, `gps.position_accuracy_mask_m`, `gps.dynamic_model` | warning | IDL1, `stationary` or a value tighter than the default |
| `gps.nmea_sentences` | warning | empty array |
| `analog.channels[i].key` | error | empty string |
| `analog.channels[i].key` | error | shares its value with an earlier channel's key |
| `analog.channels[i].scale` | error | `scale` is 0 |
| `analog.channels[i].adc_pin` / `digital.channels[j].gpio_pin` | error | two channels (any kind combination) share a pin number |
| `digital.channels[i].kind` | warning | `kind` is not `"marker"` |
| `digital.channels[i].debounce_ms` | error | negative |
| `wheel_speed.front/rear.points_per_revolution` | error | slot `enabled` true and value ≤ 0 |
| `wheel_speed.front/rear.wheel_circumference_mm` | error | slot `enabled` true and value ≤ 0 |
| `heart_rate_monitor.device_address` | error | block `enabled` true and address does not match `^([0-9A-F]{2}:){5}[0-9A-F]{2}$` |

A disabled `wheel_speed` slot, and an absent or `enabled: false`
`heart_rate_monitor` block, are not validated at all — neither is pushed to
hardware in that state (§8 "Wheel speed defaults"; §8 "Heart rate monitor").

---

## 9. Coordinate System

**ISO 8855, right-hand:**
- X: forward
- Y: left lateral
- Z: up

**Sign conventions (right-hand rule):**
- Roll (about X): positive = left side down
- Pitch (about Y): positive = nose up
- Yaw (about Z): positive = turning left

**Suspension note:** Fork compression → negative Z on sprung IMU, positive Z on unsprung. Account for this in travel calculation.

**Sensor sign convention:** LSM6DSO32 reports specific force reaction (not gravitational acceleration). Stationary and upright: `accel_z ≈ +g`. Used as gravity vector target during calibration .

---

## 10. Device Behavior

### 10.1 Power
- Soft cutoff at minimum LiPo voltage (~3.3V/cell): write SESSION_END, flush SD, BLE notify "Battery critical", power off
- Hard cutoff: hardware undervoltage lockout. FAT32 survives ungraceful power loss on append-only files.
- App shows battery level, warning below 20%

### 10.2 SD Card

**Layout.**
- All session files live under `/sessions/` at the root of the FAT32 partition.
- At session start the firmware opens `/sessions/tmp_<boot_ms>.idl0` where `<boot_ms>` is `esp_timer_get_time() / 1000`. This name is used until the first valid GPS fix arrives.
- On first fix, the file is renamed to `/sessions/YYYY-MM-DD_HH-MM-SS.idl0` using UTC from `gps_epoch_ms`.
- If no fix is ever acquired during a session, the temp name persists. The app's `/files` listing (§6.1) is filename-agnostic and accepts both.
- No subfolders by date — the flat layout matches what the prototype produced and keeps the `/files` JSON simple.

**Durability.** During logging the writer commits on a ~1 Hz cadence: it flushes the 16 KB stdio buffer to the card and `fsync`s the file, writing back the directory-entry **size** (and the FAT). FATFS does not otherwise update a file's size until `f_close` (here: the first-fix rename and session close), so this periodic fsync is what keeps a power-interrupted session from reading as truncated — it bounds the frozen-size window to one flush interval. See §5.3 (SESSION_END semantics). Samples in the final ≤1 s before a hard cut reach the card but lie beyond the committed size and require raw-device recovery.

- Min free space threshold: 200 MB (~1.3 hr at peak load)
- At threshold: stop logging, BLE notify — do not crash
- Future: overwrite oldest session (config option, default off)

### 10.3 Version Compatibility
- All versions from v1.0 forward are mutually compatible
- Config JSON: firmware ignores unknown fields; app warns if firmware is newer
- Binary format: the app supports the current schema and the immediately prior schema during a transition window (≈2 weeks after a schema bump). After the window closes, the older parser is removed; files in that older schema are no longer readable by the current app.
- Binary record types: new types skipped by old parsers — never modify existing record layouts

### 10.4 RF coexistence — WiFi SoftAP vs. BLE

The firmware enforces a hard mutex between SoftAP and BLE central
(HRM) via the §7.2 ACK protocol: `CMD_WIFI_ON` returns `0x03` while
a session is running, and `CMD_START_LOGGING` returns `0x03` while
SoftAP is up. The record button is the one exception : a
press while SoftAP is up stops WiFi mode and then starts the session,
so getting back to recording never depends on the phone. A `/download`
in progress ends at its next 8 KB chunk (the app resumes with `Range`,
§6.1); an `/ota` in progress is aborted, leaving the running image in
place. BLE `CMD_START_LOGGING` while SoftAP is up is still refused. Coordination between subsystems happens through a
FreeRTOS event group (`mode_state.{h,c}`) with bits for `WIFI_UP`
and `LOGGING_ACTIVE`. `wifi_server.c` and `session.c` are the only
producers; subsystems that need to react (HRM, IMU, GPS) subscribe
via `xEventGroupWaitBits` / `xEventGroupGetBits`. New mode-aware
subsystems opt themselves in — no central-code changes required.

When WiFi comes up the HRM link is dropped (STREAMING → SUSPENDED)
and re-established when WiFi turns off. The IMU and GPS tasks likewise
suspend their sensor bus reads while `WIFI_UP` is set: the mutex
guarantees no session is logging, so there is no consumer for sensor
data, and IMU0 shares the SPI bus with the SD card — suspending hands
the bus and CPU to the `/download` path. The IMU FIFOs are drained
(discarded) and the GPS UART flushed on resume.

**Radio handoff — BLE off in WiFi mode.** The coexistence table marks
SoftAP (station connected) + BLE as "C1 — unstable", and the
time-slicing scheme cedes up to ~50% of radio time to a connected BLE
link. The firmware therefore drops the *peripheral* GATT (phone
connection) too, once the app no longer needs it:

1. `CMD_WIFI_ON` (BLE) brings the AP up. BLE stays fully up.
2. The app links over HTTP and verifies identity via `/ping` (§6.1).
3. The app sends `POST /handoff`; firmware disconnects the phone and
   stops advertising. WiFi now owns the radio outright.
4. WiFi mode ends via `POST /wifi_off` (HTTP), after which the AP
   tears down and BLE advertising resumes; the app reconnects.

Until `/handoff` arrives, `CMD_WIFI_OFF` over BLE remains the abort
path — a phone that never achieves an HTTP link is never stranded
without a control channel.

**No-activity failsafe.** While in WiFi mode the firmware tracks AP
station count and the last-HTTP-request time. Five minutes with no
connected station, or five minutes with no HTTP request, exits WiFi
mode autonomously and resumes BLE advertising — the device can never
be stranded in AP mode draining battery. Any request, `/ping`
included, restarts the clock.

Tighter once the phone has joined, so the logger is back on Bluetooth within seconds when the phone
walks away or the app dies: a station that joined and then left with
none back within **5 s**, or **60 s** with no HTTP request while BLE is
handed off, also exits WiFi mode. Before any station joins, the five
minutes stand.
