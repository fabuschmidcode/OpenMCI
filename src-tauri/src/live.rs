// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

use crate::{
    arduino::{cli_version, compile, flash_compiled, installed_core_version, serial_ports},
    describe, profile_fqbn, validate_probe_port, BuildResult, SerialPort,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, Read, Write},
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Manager, State};

#[derive(Default)]
pub struct Sessions(Mutex<Option<Session>>);

struct Session {
    id: String,
    port: Box<dyn serialport::SerialPort>,
    framing: LineBuffer,
    outputs: BTreeMap<u8, (char, Instant)>,
    buses: BTreeMap<u8, (BusKind, Instant)>,
    keepalive: Option<Instant>,
}

#[derive(Default)]
struct LineBuffer {
    line: Vec<u8>,
    discard_line: bool,
}

#[derive(Serialize)]
pub struct Sample {
    gpio: u8,
    kind: char,
    value: u32,
}

#[derive(Default, Serialize)]
pub struct SerialBatch {
    samples: Vec<Sample>,
    outputs: Vec<OutputReport>,
    armed: Option<bool>,
    lines: Vec<String>,
    /// Text without a line end yet, such as a prompt. Only set once the board pauses.
    partial: Option<String>,
}

#[derive(Serialize)]
pub struct OutputReport {
    gpio: u8,
    kind: char,
    value: Option<u16>,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum OutputCommand {
    Release,
    Set { gpio: u8, kind: char, value: u16 },
    /// Sends bytes to a device on an interface and reads some back. `address` is the SPI mode for SPI.
    Bus { bus: u8, address: u8, read: u8, data: Vec<u8> },
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum TestMode {
    Input,
    Pullup,
    Analog,
    Output,
    Pwm,
    Dac,
    Touch,
}

/// The parts of src/board-pins.json the live test needs. The UI reads the same file.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BoardPins {
    #[serde(default)]
    chip: String,
    #[serde(default)]
    uart: Vec<u8>,
    editable: Vec<u8>,
    adc1: Vec<u8>,
    adc2: Vec<u8>,
    touch: Vec<u8>,
    dac: Vec<u8>,
    input_only: Vec<u8>,
    no_pwm: Vec<u8>,
    usb_options: String,
}

fn board_pins(board: &str) -> Result<BoardPins, String> {
    let mut boards: BTreeMap<String, BoardPins> =
        serde_json::from_str(include_str!("../../src/board-pins.json"))
            .map_err(|error| error.to_string())?;
    if let Some(pins) = boards.remove(board) {
        return Ok(pins);
    }
    let own = crate::extensions::board_pins(board).ok_or("Für dieses Board gibt es kein Testprogramm.")?;
    serde_json::from_value(own).map_err(|error| error.to_string())
}

/// Checks the pin data of a board that does not come with OpenMCI.
pub(crate) fn check_board_pins(pins: &serde_json::Value) -> Result<(), String> {
    let pins: BoardPins = serde_json::from_value(pins.clone()).map_err(|error| error.to_string())?;
    let lists = [&pins.editable, &pins.adc1, &pins.adc2, &pins.touch, &pins.dac, &pins.input_only, &pins.no_pwm];
    if lists.into_iter().flatten().any(|gpio| *gpio > 56) {
        return Err("Es gibt nur GPIO 0 bis 56.".into());
    }
    let option = |text: &str| !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"_-.=".contains(&byte));
    if !pins.usb_options.is_empty() && !pins.usb_options.split(',').all(option) {
        return Err("Die USB-Optionen sind ungültig.".into());
    }
    Ok(())
}

/// Appends board options to a FQBN: the first option follows ":", further ones ",".
fn with_options(fqbn: &str, options: &str) -> String {
    if options.is_empty() {
        fqbn.to_owned()
    } else if fqbn.split(':').count() > 3 {
        format!("{fqbn},{options}")
    } else {
        format!("{fqbn}:{options}")
    }
}

/// Maximum value an output kind accepts: digital 0/1, DAC 8 bit, PWM 12 bit.
fn output_max(kind: char) -> u16 {
    match kind {
        'D' => 1,
        'A' => 255,
        _ => 4095,
    }
}

#[derive(Deserialize)]
pub struct TestPin {
    gpio: u8,
    mode: TestMode,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
enum BusKind {
    Uart,
    I2c,
    Spi,
    Twai,
}

impl BusKind {
    const ALL: [BusKind; 4] = [BusKind::Uart, BusKind::I2c, BusKind::Spi, BusKind::Twai];

    fn name(self) -> &'static str {
        match self {
            BusKind::Uart => "uart",
            BusKind::I2c => "i2c",
            BusKind::Spi => "spi",
            BusKind::Twai => "twai",
        }
    }

    /// Letter in the test program and the switch that compiles it in.
    fn code(self) -> (char, &'static str) {
        match self {
            BusKind::Uart => ('u', "CS_UART"),
            BusKind::I2c => ('i', "CS_I2C"),
            BusKind::Spi => ('s', "CS_SPI"),
            BusKind::Twai => ('c', "CS_TWAI"),
        }
    }

    /// Signals in the order of the test program; the second value says whether the chip drives it.
    fn signals(self) -> &'static [(&'static str, bool)] {
        match self {
            BusKind::Uart | BusKind::Twai => &[("rx", false), ("tx", true)],
            BusKind::I2c => &[("sda", true), ("scl", true)],
            BusKind::Spi => &[("sck", true), ("miso", false), ("mosi", true), ("cs", true)],
        }
    }

    fn speed_ok(self, speed: u32) -> bool {
        match self {
            BusKind::Uart => (1_200..=2_000_000).contains(&speed),
            BusKind::I2c => (10_000..=1_000_000).contains(&speed),
            BusKind::Spi => (100_000..=40_000_000).contains(&speed),
            BusKind::Twai => [125_000, 250_000, 500_000, 1_000_000].contains(&speed),
        }
    }

    /// How many a chip has, as in src/generator.ts.
    fn limit(self, chip: &str) -> usize {
        match (self, chip) {
            (BusKind::Twai, _) | (_, "ESP32-C3" | "ESP32-C6") | (BusKind::Uart, "ESP32-S2") => 1,
            _ => 2,
        }
    }
}

#[derive(Deserialize)]
pub struct TestBus {
    kind: BusKind,
    pins: BTreeMap<String, u8>,
    speed: u32,
}

/// The board is connected without a USB-to-serial chip, so its own RX and TX are free.
fn native_usb(port: &SerialPort) -> bool {
    let id = |key: &str| {
        let text = port.properties.get(key).map(|value| value.to_ascii_lowercase()).unwrap_or_default();
        text.trim_start_matches("0x").to_owned()
    };
    match id("vid").as_str() {
        "303a" => true,
        "2886" => ["0056", "8056"].contains(&id("pid").as_str()),
        _ => false,
    }
}

/// Switches and rows of the interfaces for the test program. Pins they take are added to `taken`.
fn bus_rows(
    layout: &BoardPins,
    buses: &[TestBus],
    native_usb: bool,
    taken: &mut std::collections::HashSet<u8>,
) -> Result<(String, String), String> {
    let mut rows = Vec::new();
    for (index, bus) in buses.iter().enumerate() {
        let name = bus.kind.name().to_uppercase();
        let unit = buses[..index].iter().filter(|other| other.kind == bus.kind).count();
        if unit >= bus.kind.limit(&layout.chip) {
            return Err(format!("{name}: So viele Anschlüsse hat dieser Chip nicht."));
        }
        if !bus.kind.speed_ok(bus.speed) {
            return Err(format!("{name}: Diese Geschwindigkeit geht nicht."));
        }
        if bus.pins.keys().any(|signal| !bus.kind.signals().iter().any(|(known, _)| known == signal)) {
            return Err(format!("{name}: Unbekanntes Signal."));
        }
        let mut pins = Vec::new();
        for (signal, driven) in bus.kind.signals() {
            let Some(gpio) = bus.pins.get(*signal).copied() else {
                if bus.kind == BusKind::Uart && *signal == "tx" {
                    pins.push(-1);
                    continue;
                }
                return Err(format!("{name}: {} hat noch keinen Pin.", signal.to_uppercase()));
            };
            let free = if layout.uart.contains(&gpio) { native_usb } else { layout.editable.contains(&gpio) };
            if !free || (*driven && layout.input_only.contains(&gpio)) || !taken.insert(gpio) {
                return Err(format!("GPIO {gpio} geht nicht für {name} {}.", signal.to_uppercase()));
            }
            pins.push(i16::from(gpio));
        }
        let join = |separator: &str| pins.iter().map(i16::to_string).collect::<Vec<_>>().join(separator);
        rows.push(format!(
            "  {{ '{}', {unit}, {{ {} }}, {speed}, \"{},{},{speed}\" }},",
            bus.kind.code().0,
            join(", "),
            bus.kind.name(),
            join("."),
            speed = bus.speed,
        ));
    }
    let switches = BusKind::ALL.iter().filter_map(|kind| {
        let count = buses.iter().filter(|bus| bus.kind == *kind).count();
        (count > 0).then(|| format!("#define {} {count}", kind.code().1))
    });
    Ok((switches.collect::<Vec<_>>().join("\n"), rows.join("\n")))
}

fn diagnostic_sketch(
    board: &str,
    pins: &[TestPin],
    buses: &[TestBus],
    native_usb: bool,
) -> Result<String, String> {
    let layout = board_pins(board)?;
    if pins.is_empty() && buses.is_empty() {
        return Err("Wähle mindestens einen Pin für den Test.".into());
    }
    let mut seen = std::collections::HashSet::new();
    let mut rows = Vec::new();
    for pin in pins {
        let gpio = pin.gpio;
        let input_only = layout.input_only.contains(&gpio);
        let supported = match pin.mode {
            TestMode::Input => true,
            TestMode::Pullup | TestMode::Output => !input_only,
            TestMode::Pwm => !input_only && !layout.no_pwm.contains(&gpio),
            TestMode::Analog => layout.adc1.contains(&gpio) || layout.adc2.contains(&gpio),
            TestMode::Touch => layout.touch.contains(&gpio),
            TestMode::Dac => layout.dac.contains(&gpio),
        };
        if !layout.editable.contains(&gpio) || !seen.insert(gpio) || !supported {
            return Err(format!(
                "GPIO {gpio} ist für diesen Testmodus nicht verfügbar."
            ));
        }
        let kind = match pin.mode {
            TestMode::Input => 'd',
            TestMode::Pullup => 'u',
            TestMode::Analog => 'a',
            TestMode::Output => 'D',
            TestMode::Pwm => 'P',
            TestMode::Dac => 'A',
            TestMode::Touch => 't',
        };
        rows.push(format!("  {{ {gpio}, '{kind}', -1 }},"));
    }
    rows.sort_unstable();
    let (switches, bus_list) = bus_rows(&layout, buses, native_usb, &mut seen)?;
    Ok(include_str!("live-test.ino")
        .replace("/*PIN_LIST*/", &rows.join("\n"))
        .replace("/*BUS_FLAGS*/", &switches)
        .replace("/*BUS_LIST*/", &bus_list))
}

const FIRMWARE_FILES: [&str; 3] = [
    "OpenMCILiveTest.ino.bin",
    "OpenMCILiveTest.ino.bootloader.bin",
    "OpenMCILiveTest.ino.partitions.bin",
];

fn cached_firmware(folder: &Path, key: &str) -> bool {
    fs::read_to_string(folder.join("build-key")).is_ok_and(|saved| saved == key)
        && FIRMWARE_FILES.iter().all(|file| {
            fs::metadata(folder.join(file))
                .is_ok_and(|metadata| metadata.is_file() && metadata.len() > 0)
        })
}

fn publish_firmware(cache: &Path, target: &Path, key: &str, build: &Path) -> io::Result<()> {
    let staging = tempfile::tempdir_in(cache)?;
    for file in FIRMWARE_FILES {
        fs::copy(build.join(file), staging.path().join(file))?;
    }
    fs::write(staging.path().join("build-key"), key)?;
    fs::rename(staging.path(), target)
}

fn flash_live_cached(
    cache: &Path,
    source: &str,
    fqbn: &str,
    port: &SerialPort,
) -> Result<BuildResult, String> {
    if !serial_ports()?.contains(port) {
        return Err(
            "Der ausgewählte Port ist nicht mehr verfügbar. Suche die Ports erneut.".into(),
        );
    }
    let core = installed_core_version("esp32:esp32")?.ok_or("Das ESP32-Boardpaket fehlt.")?;
    let key = serde_json::to_string(&(fqbn, core, cli_version()?, source))
        .map_err(|error| error.to_string())?;
    let mut hash = DefaultHasher::new();
    key.hash(&mut hash);
    let target = cache.join(format!("{:016x}", hash.finish()));

    let project = tempfile::tempdir().map_err(describe)?;
    let folder = project.path().join("OpenMCILiveTest");
    fs::create_dir(&folder).map_err(describe)?;
    let path = folder.join("OpenMCILiveTest.ino");
    fs::write(&path, source).map_err(describe)?;
    if cached_firmware(&target, &key) {
        let mut result = flash_compiled(&path, port, fqbn, &target)?;
        result.stdout.insert_str(
            0,
            "Passendes Testprogramm aus dem lokalen Zwischenspeicher.\n",
        );
        return Ok(result);
    }

    let firmware = tempfile::tempdir().map_err(describe)?;
    let mut result = compile(path.clone(), fqbn, Some(firmware.path()))?;
    if !result.success {
        return Ok(result);
    }
    if let Err(error) = fs::create_dir_all(cache)
        .and_then(|()| publish_firmware(cache, &target, &key, firmware.path()))
    {
        if !cached_firmware(&target, &key) {
            result.stderr.push_str(&format!(
                "Testprogramm konnte nicht zwischengespeichert werden: {error}\n"
            ));
        }
    }
    let flashed = flash_compiled(&path, port, fqbn, firmware.path())?;
    result.success = flashed.success;
    result.stdout.push_str(&flashed.stdout);
    result.stderr.push_str(&flashed.stderr);
    Ok(result)
}

#[tauri::command]
pub async fn flash_live_test(
    app: tauri::AppHandle,
    port: SerialPort,
    board: String,
    pins: Vec<TestPin>,
    buses: Vec<TestBus>,
    state: State<'_, Arc<Sessions>>,
) -> Result<BuildResult, String> {
    let source = diagnostic_sketch(&board, &pins, &buses, native_usb(&port))?;
    let mut fqbn = profile_fqbn(&board)?;
    // Boards on their native USB port need Serial on USB CDC for the test protocol.
    if port.properties.get("vid").is_some_and(|value| {
        value.eq_ignore_ascii_case("0x303a") || value.eq_ignore_ascii_case("303a")
    }) {
        fqbn = with_options(&fqbn, &board_pins(&board)?.usb_options);
    }
    let state = state.inner().clone();
    let cache = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("Live-Testprogramme");
    tauri::async_runtime::spawn_blocking(move || {
        state.exclusive(|| flash_live_cached(&cache, &source, &fqbn, &port))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn parse_sample(line: &[u8]) -> Option<Sample> {
    let mut fields = std::str::from_utf8(line).ok()?.trim().split(',');
    if fields.next()? != "CS_PIN" {
        return None;
    }
    let gpio: u8 = fields.next()?.parse().ok()?;
    let kind = match fields.next()? {
        "d" => 'd',
        "u" => 'u',
        "a" => 'a',
        "t" => 't',
        _ => return None,
    };
    let value: u32 = fields.next()?.parse().ok()?;
    let max = match kind {
        'a' => 4095,
        't' => u32::MAX,
        _ => 1,
    };
    (fields.next().is_none() && gpio <= 48 && value <= max)
        .then_some(Sample { gpio, kind, value })
}

fn parse_output(line: &[u8]) -> Option<OutputReport> {
    let mut fields = std::str::from_utf8(line).ok()?.trim().split(',');
    if fields.next()? != "CS_OUT" {
        return None;
    }
    let gpio: u8 = fields.next()?.parse().ok()?;
    let kind = match fields.next()? {
        "D" => 'D',
        "P" => 'P',
        "A" => 'A',
        _ => return None,
    };
    let value = match fields.next()? {
        "-1" => None,
        raw => {
            let value: u16 = raw.parse().ok()?;
            if value > output_max(kind) {
                return None;
            }
            Some(value)
        }
    };
    (gpio <= 48 && fields.next().is_none()).then_some(OutputReport { gpio, kind, value })
}

fn output_report_is_fresh(time: Instant) -> bool {
    time.elapsed() <= Duration::from_millis(800)
}

/// "CS_BUS,<number>,<kind>,…" says that the test program runs this interface.
fn parse_bus(line: &str) -> Option<(u8, BusKind)> {
    let mut fields = line.strip_prefix("CS_BUS,")?.split(',');
    let bus = fields.next()?.parse().ok()?;
    let name = fields.next()?;
    let kind = BusKind::ALL.into_iter().find(|kind| kind.name() == name)?;
    Some((bus, kind))
}

const BUS_BYTES: usize = 32;

/// The lines that make the test program send `data` and read back `read` bytes.
fn bus_lines(kind: BusKind, bus: u8, address: u8, read: u8, data: &[u8]) -> Result<String, String> {
    let line = |data: &[u8]| {
        let hex: String = data.iter().map(|byte| format!("{byte:02X}")).collect();
        format!("CS_DO,{bus},{address},{read},{hex}\n")
    };
    let whole = data.len() <= BUS_BYTES && usize::from(read) <= BUS_BYTES;
    match kind {
        BusKind::Uart if read == 0 && address == 0 && (1..=4 * BUS_BYTES).contains(&data.len()) => {
            Ok(data.chunks(BUS_BYTES).map(line).collect())
        }
        BusKind::I2c if whole && (0x08..=0x77).contains(&address) && (read > 0 || !data.is_empty()) => Ok(line(data)),
        BusKind::Spi if whole && address <= 3 && read == 0 && !data.is_empty() => Ok(line(data)),
        BusKind::Twai => Err("Über CAN wird nur mitgehört.".into()),
        _ => Err("Diese Daten lassen sich nicht senden. Möglich sind höchstens 32 Byte, über UART 128.".into()),
    }
}

impl Session {
    fn read(&mut self) -> io::Result<SerialBatch> {
        if !self
            .outputs
            .values()
            .any(|(_, time)| output_report_is_fresh(*time))
        {
            self.keepalive = None;
        }
        if self
            .keepalive
            .is_some_and(|sent| sent.elapsed() >= Duration::from_millis(350))
        {
            self.port.write_all(b"CS_KEEP\n")?;
            self.keepalive = Some(Instant::now());
        }
        let mut buffer = [0u8; 2048];
        let size = match self.port.read(&mut buffer) {
            Ok(size) => size,
            Err(error) if error.kind() == io::ErrorKind::TimedOut => {
                return Ok(SerialBatch { partial: Some(self.framing.partial()), ..SerialBatch::default() })
            }
            Err(error) => return Err(error),
        };
        let batch = self.framing.push(&buffer[..size]);
        let now = Instant::now();
        for report in &batch.outputs {
            self.outputs.insert(report.gpio, (report.kind, now));
        }
        for (bus, kind) in batch.lines.iter().filter_map(|line| parse_bus(line)) {
            self.buses.insert(bus, (kind, now));
        }
        Ok(batch)
    }

    fn control(&mut self, command: OutputCommand) -> Result<(), String> {
        match command {
            OutputCommand::Release => {
                self.keepalive = None;
                self.port.write_all(b"CS_RELEASE\n").map_err(describe)?;
            }
            OutputCommand::Set { gpio, kind, value } => {
                let pin_available = self
                    .outputs
                    .get(&gpio)
                    .is_some_and(|(actual, time)| *actual == kind && output_report_is_fresh(*time));
                if !pin_available {
                    return Err("Das Testprogramm meldet diesen Ausgang nicht.".into());
                }
                if value > output_max(kind) {
                    return Err("Der Sollwert liegt ausserhalb des gültigen Bereichs.".into());
                }
                self.port
                    .write_all(format!("CS_ARM\nCS_SET,{gpio},{value}\n").as_bytes())
                    .map_err(describe)?;
                self.keepalive = Some(Instant::now());
            }
            OutputCommand::Bus { bus, address, read, data } => {
                let kind = self
                    .buses
                    .get(&bus)
                    .filter(|(_, time)| time.elapsed() <= Duration::from_secs(3))
                    .map(|(kind, _)| *kind)
                    .ok_or("Das Testprogramm meldet diesen Anschluss nicht.")?;
                let lines = bus_lines(kind, bus, address, read, &data)?;
                self.port.write_all(lines.as_bytes()).map_err(describe)?;
            }
        }
        Ok(())
    }
}

/// Longest text the serial monitor sends at once, including the line end.
const MAX_TEXT: usize = 1024;

/// Checks what the user typed. Lines starting with CS_ steer the test program and would bypass
/// the range checks of the outputs, so they are only sent by OpenMCI itself.
fn check_text(text: &str) -> Result<(), String> {
    if text.is_empty() {
        return Err("Gib zuerst einen Text ein.".into());
    }
    if text.len() > MAX_TEXT {
        return Err("Der Text ist zu lang. Möglich sind höchstens 1024 Byte.".into());
    }
    if text.split(['\n', '\r']).any(|line| line.trim_start().starts_with("CS_")) {
        return Err("Befehle, die mit «CS_» beginnen, sind für die Live-Pins reserviert.".into());
    }
    Ok(())
}

impl LineBuffer {
    fn partial(&self) -> String {
        String::from_utf8_lossy(&self.line).trim_end_matches('\r').to_owned()
    }

    fn push(&mut self, bytes: &[u8]) -> SerialBatch {
        let mut batch = SerialBatch::default();
        for byte in bytes {
            if *byte == b'\n' {
                if !self.discard_line {
                    batch.samples.extend(parse_sample(&self.line));
                    batch.outputs.extend(parse_output(&self.line));
                    match self.line.strip_suffix(b"\r").unwrap_or(&self.line) {
                        b"CS_ARMED,0" => batch.armed = Some(false),
                        b"CS_ARMED,1" => batch.armed = Some(true),
                        _ => {}
                    }
                }
                let mut line = String::from_utf8_lossy(&self.line)
                    .trim_end_matches('\r')
                    .to_owned();
                if self.discard_line {
                    line.push('…');
                }
                batch.lines.push(line);
                self.line.clear();
                self.discard_line = false;
            } else if self.line.len() < 1024 {
                self.line.push(*byte);
            } else {
                self.discard_line = true;
            }
        }
        batch
    }
}

impl Sessions {
    pub fn exclusive<T>(&self, action: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
        let session = self.0.lock().map_err(|error| error.to_string())?;
        if session.is_some() {
            return Err("Trenne zuerst die Live-Verbindung.".into());
        }
        action()
    }
}

#[tauri::command]
pub async fn open_live_pins(
    session_id: String,
    port: SerialPort,
    native_usb: bool,
    baud: u32,
    state: State<'_, Arc<Sessions>>,
) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.0.lock().map_err(|error| error.to_string())?;
        if session.is_some() {
            return Err("Eine Live-Verbindung ist bereits geöffnet.".into());
        }
        validate_probe_port(&serial_ports()?, &port, None)?;
        let mut serial = serialport::new(port.address, baud)
            .timeout(Duration::from_millis(120))
            .dtr_on_open(native_usb)
            .open()
            .map_err(|error| error.to_string())?;
        if native_usb {
            serial
                .write_request_to_send(true)
                .map_err(|error| error.to_string())?;
        }
        *session = Some(Session {
            id: session_id,
            port: serial,
            framing: LineBuffer::default(),
            outputs: BTreeMap::new(),
            buses: BTreeMap::new(),
            keepalive: None,
        });
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn read_live_pins(
    session_id: String,
    state: State<'_, Arc<Sessions>>,
) -> Result<SerialBatch, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.0.lock().map_err(|error| error.to_string())?;
        let live = session
            .as_mut()
            .filter(|live| live.id == session_id)
            .ok_or("Live-Verbindung beendet.")?;
        match live.read() {
            Ok(samples) => Ok(samples),
            Err(error) => {
                *session = None;
                Err(format!("Live-Verbindung unterbrochen. {}", describe(error)))
            }
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn close_live_pins(
    session_id: String,
    state: State<'_, Arc<Sessions>>,
) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.0.lock().map_err(|error| error.to_string())?;
        if session.as_ref().is_some_and(|live| live.id == session_id) {
            if let Some(mut live) = session.take() {
                if live.keepalive.is_some() {
                    let _ = live.control(OutputCommand::Release);
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn control_live_output(
    session_id: String,
    command: OutputCommand,
    state: State<'_, Arc<Sessions>>,
) -> Result<(), String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.0.lock().map_err(|error| error.to_string())?;
        session
            .as_mut()
            .filter(|live| live.id == session_id)
            .ok_or("Live-Verbindung beendet.")?
            .control(command)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Sends text from the serial monitor to the board, exactly as given.
#[tauri::command]
pub async fn send_live_text(
    session_id: String,
    text: String,
    state: State<'_, Arc<Sessions>>,
) -> Result<(), String> {
    check_text(&text)?;
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = state.0.lock().map_err(|error| error.to_string())?;
        let live = session
            .as_mut()
            .filter(|live| live.id == session_id)
            .ok_or("Live-Verbindung beendet.")?;
        // At a low baud rate a long text takes longer than the short timeout for reading.
        let reading = live.port.timeout();
        live.port.set_timeout(Duration::from_secs(4)).map_err(|error| error.to_string())?;
        let sent = live.port.write_all(text.as_bytes());
        live.port.set_timeout(reading).map_err(|error| error.to_string())?;
        sent.map_err(|error| format!("Das Board hat den Text nicht angenommen. {}", describe(error)))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_text_is_checked_before_it_is_sent() {
        assert!(check_text("led an\r\n").is_ok());
        assert!(check_text("\n").is_ok());
        assert!(check_text("").is_err());
        assert!(check_text(&"x".repeat(1025)).is_err());
        assert!(check_text("CS_SET,4,1\n").is_err());
        assert!(check_text("ok\r CS_ARM").is_err());
    }

    #[test]
    fn a_prompt_without_line_end_is_kept_as_partial_text() {
        let mut buffer = LineBuffer::default();
        assert_eq!(buffer.push(b"fertig\nName? ").lines, ["fertig"]);
        assert_eq!(buffer.partial(), "Name? ");
        assert_eq!(buffer.push(b"\n").lines, ["Name? "]);
        assert_eq!(buffer.partial(), "");
    }

    fn pin_sketch(board: &str, pins: &[TestPin]) -> Result<String, String> {
        diagnostic_sketch(board, pins, &[], false)
    }

    fn bus(kind: BusKind, pins: &[(&str, u8)]) -> TestBus {
        let speed = match kind {
            BusKind::Uart => 115_200,
            BusKind::I2c => 100_000,
            BusKind::Spi => 4_000_000,
            BusKind::Twai => 500_000,
        };
        TestBus { kind, pins: pins.iter().map(|(name, gpio)| ((*name).to_owned(), *gpio)).collect(), speed }
    }

    #[test]
    fn test_program_contains_the_chosen_interfaces() {
        let buses = [
            bus(BusKind::I2c, &[("sda", 5), ("scl", 6)]),
            bus(BusKind::Uart, &[("rx", 44)]),
        ];
        let text = diagnostic_sketch("xiao-esp32s3", &[], &buses, true).unwrap();
        assert!(text.contains("#define CS_UART 1\n#define CS_I2C 1\n"));
        assert!(!text.contains("#define CS_SPI"));
        assert!(text.contains("{ 'i', 0, { 5, 6 }, 100000, \"i2c,5.6,100000\" },"));
        assert!(text.contains("{ 'u', 0, { 44, -1 }, 115200, \"uart,44.-1,115200\" },"));
        let plain = pin_sketch("xiao-esp32s3", &[TestPin { gpio: 4, mode: TestMode::Input }]).unwrap();
        assert!(!plain.contains("#define CS_UART") && !plain.contains("/*BUS"));
    }

    #[test]
    fn interfaces_only_use_free_and_suitable_pins() {
        let sketch = |board: &str, buses: &[TestBus], native| diagnostic_sketch(board, &[], buses, native);
        let uart = |rx, tx| bus(BusKind::Uart, &[("rx", rx), ("tx", tx)]);
        // RX and TX of the board carry the test program itself, except on native USB.
        assert!(sketch("xiao-esp32s3", &[uart(44, 43)], true).is_ok());
        assert!(sketch("xiao-esp32s3", &[uart(44, 43)], false).is_err());
        assert!(sketch("esp32-devkit-v1", &[uart(3, 1)], false).is_err());
        // Input-only pins can listen but not send.
        assert!(sketch("esp32-devkit-v1", &[uart(34, 25)], false).is_ok());
        assert!(sketch("esp32-devkit-v1", &[uart(25, 34)], false).is_err());
        // No pin twice, no missing signal, no unknown one, not more than the chip has.
        assert!(sketch("xiao-esp32s3", &[uart(4, 4)], true).is_err());
        assert!(diagnostic_sketch("xiao-esp32s3", &[TestPin { gpio: 4, mode: TestMode::Input }], &[uart(4, 5)], true).is_err());
        assert!(sketch("xiao-esp32s3", &[bus(BusKind::I2c, &[("sda", 5)])], true).is_err());
        assert!(sketch("xiao-esp32s3", &[bus(BusKind::Uart, &[("rx", 5), ("cs", 6)])], true).is_err());
        assert!(sketch("xiao-esp32s3", &[uart(4, 5), uart(6, 7)], true).is_ok());
        assert!(sketch("esp32c3-supermini", &[uart(4, 5), uart(6, 7)], true).is_err());
        let mut fast = uart(4, 5);
        fast.speed = 9_000_000;
        assert!(sketch("xiao-esp32s3", &[fast], true).is_err());
    }

    #[test]
    fn only_native_usb_frees_the_serial_pins() {
        let port = |vid: &str, pid: &str| SerialPort {
            address: "COM5".into(),
            properties: [("vid".to_owned(), vid.to_owned()), ("pid".to_owned(), pid.to_owned())].into(),
            protocol: "serial".into(),
            label: String::new(),
            hardware_id: String::new(),
            protocol_label: String::new(),
        };
        assert!(native_usb(&port("0x303A", "0x1001")) && native_usb(&port("2886", "0056")));
        assert!(!native_usb(&port("0x10C4", "0xEA60")) && !native_usb(&port("0x2886", "0x0001")));
    }

    #[test]
    fn interface_commands_stay_within_their_limits() {
        assert_eq!(bus_lines(BusKind::I2c, 1, 0x68, 2, &[0x6B]).unwrap(), "CS_DO,1,104,2,6B\n");
        assert_eq!(bus_lines(BusKind::Spi, 0, 3, 0, &[0x9F, 0]).unwrap(), "CS_DO,0,3,0,9F00\n");
        // Long text goes out in several lines, as the test program takes 32 bytes at a time.
        assert_eq!(bus_lines(BusKind::Uart, 0, 0, 0, &[b'A'; 40]).unwrap().lines().count(), 2);
        assert!(bus_lines(BusKind::Uart, 0, 0, 0, &[0; 129]).is_err());
        assert!(bus_lines(BusKind::I2c, 0, 0x78, 1, &[]).is_err());
        assert!(bus_lines(BusKind::I2c, 0, 0x68, 0, &[]).is_err());
        assert!(bus_lines(BusKind::I2c, 0, 0x68, 33, &[]).is_err());
        assert!(bus_lines(BusKind::Spi, 0, 4, 0, &[1]).is_err());
        assert!(bus_lines(BusKind::Twai, 0, 0, 0, &[1]).is_err());
        assert_eq!(parse_bus("CS_BUS,2,i2c,5.6,100000,ok"), Some((2, BusKind::I2c)));
        assert_eq!(parse_bus("CS_BUS,2,usb,1"), None);
        assert_eq!(parse_bus("CS_RX,0,CS_BUS,1,uart"), None);
    }

    #[test]
    #[ignore = "Benötigt Arduino CLI und den ESP32-Core"]
    fn generated_live_test_compiles_with_interfaces() {
        let all = |pins: [u8; 10], count: usize| {
            let [a, b, c, d, e, f, g, h, i, j] = pins;
            let mut list = vec![
                bus(BusKind::Uart, &[("rx", a), ("tx", b)]),
                bus(BusKind::I2c, &[("sda", c), ("scl", d)]),
                bus(BusKind::Spi, &[("sck", e), ("miso", f), ("mosi", g), ("cs", h)]),
                bus(BusKind::Twai, &[("rx", i), ("tx", j)]),
            ];
            list.truncate(count);
            list
        };
        let cases = [
            ("xiao-esp32s3", vec![bus(BusKind::Uart, &[("rx", 44)]), bus(BusKind::I2c, &[("sda", 5), ("scl", 6)]), bus(BusKind::Spi, &[("sck", 7), ("miso", 8), ("mosi", 9), ("cs", 4)])]),
            ("xiao-esp32s3", vec![bus(BusKind::Uart, &[("rx", 1), ("tx", 2)]), bus(BusKind::Uart, &[("rx", 4)]), bus(BusKind::I2c, &[("sda", 5), ("scl", 6)]), bus(BusKind::I2c, &[("sda", 7), ("scl", 8)])]),
            ("xiao-esp32s3", vec![bus(BusKind::Twai, &[("rx", 1), ("tx", 2)])]),
            ("waveshare-n8r8", vec![bus(BusKind::Spi, &[("sck", 4), ("miso", 5), ("mosi", 6), ("cs", 7)]), bus(BusKind::Spi, &[("sck", 8), ("miso", 9), ("mosi", 10), ("cs", 11)])]),
            ("esp32-devkit-v1", all([16, 17, 21, 22, 18, 19, 23, 5, 25, 26], 4)),
            ("esp32c3-supermini", all([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 4)),
            ("esp32c6-devkitc1", all([0, 1, 2, 3, 4, 5, 6, 7, 9, 10], 4)),
        ];
        for (board, buses) in cases {
            let root = tempfile::tempdir().unwrap();
            let folder = root.path().join("OpenMCILiveTest");
            fs::create_dir(&folder).unwrap();
            let path = folder.join("OpenMCILiveTest.ino");
            fs::write(&path, diagnostic_sketch(board, &[], &buses, true).unwrap()).unwrap();
            let fqbn = with_options(&profile_fqbn(board).unwrap(), &board_pins(board).unwrap().usb_options);
            let result = compile(path, &fqbn, None).unwrap();
            assert!(result.success, "{board}: {}", result.stderr);
        }
    }

    #[test]
    fn diagnostic_sketch_only_accepts_supported_pins() {
        let pin = |gpio, mode| TestPin { gpio, mode };
        let text = pin_sketch(
            "xiao-esp32s3",
            &[pin(4, TestMode::Input), pin(5, TestMode::Analog)],
        )
        .unwrap();
        assert!(text.contains("{ 4, 'd', -1 }"));
        assert!(text.contains("{ 5, 'a', -1 }"));
        assert!(pin_sketch("xiao-esp32s3", &[pin(3, TestMode::Output)]).is_err());
        assert!(pin_sketch("xiao-esp32s3", &[pin(3, TestMode::Pullup)]).is_err());
        assert!(pin_sketch("waveshare-n8r8", &[pin(21, TestMode::Analog)]).is_err());
    }

    #[test]
    fn new_boards_use_shared_pin_capabilities() {
        let pin = |gpio, mode| TestPin { gpio, mode };
        let text = pin_sketch(
            "esp32-devkit-v1",
            &[pin(25, TestMode::Dac), pin(4, TestMode::Touch), pin(34, TestMode::Analog)],
        )
        .unwrap();
        assert!(text.contains("{ 25, 'A', -1 }") && text.contains("{ 4, 't', -1 }"));
        // Input-only pins of the ESP32 have no pull-up and cannot drive outputs.
        assert!(pin_sketch("esp32-devkit-v1", &[pin(34, TestMode::Pullup)]).is_err());
        assert!(pin_sketch("esp32-devkit-v1", &[pin(35, TestMode::Pwm)]).is_err());
        assert!(pin_sketch("esp32-devkit-v1", &[pin(26, TestMode::Dac)]).is_ok());
        assert!(pin_sketch("esp32-devkit-v1", &[pin(27, TestMode::Dac)]).is_err());
        assert!(pin_sketch("esp32c3-supermini", &[pin(4, TestMode::Touch)]).is_err());
        assert!(pin_sketch("esp32c6-devkitc1", &[pin(8, TestMode::Output)]).is_err());
        assert!(pin_sketch("esp32", &[pin(4, TestMode::Input)]).is_err());
        assert_eq!(board_pins("esp32c3-supermini").unwrap().usb_options, "CDCOnBoot=cdc");
        assert_eq!(with_options("esp32:esp32:esp32c3", "CDCOnBoot=cdc"), "esp32:esp32:esp32c3:CDCOnBoot=cdc");
        assert_eq!(with_options("esp32:esp32:esp32s3:PSRAM=opi", "CDCOnBoot=cdc"), "esp32:esp32:esp32s3:PSRAM=opi,CDCOnBoot=cdc");
        assert_eq!(with_options("esp32:esp32:esp32", ""), "esp32:esp32:esp32");
    }

    #[test]
    fn parses_touch_readings_and_dac_outputs() {
        let touch = parse_sample(b"CS_PIN,4,t,123456").unwrap();
        assert_eq!((touch.kind, touch.value), ('t', 123456));
        let dac = parse_output(b"CS_OUT,25,A,200").unwrap();
        assert_eq!((dac.kind, dac.value), ('A', Some(200)));
        assert!(parse_output(b"CS_OUT,25,A,256").is_none());
        assert!(parse_sample(b"CS_PIN,4,a,4096").is_none());
    }

    #[test]
    #[ignore = "Benötigt Arduino CLI und den ESP32-Core"]
    fn generated_live_test_compiles_for_xiao() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("OpenMCILiveTest");
        fs::create_dir(&folder).unwrap();
        let path = folder.join("OpenMCILiveTest.ino");
        fs::write(
            &path,
            pin_sketch(
                "xiao-esp32s3",
                &[
                    TestPin {
                        gpio: 4,
                        mode: TestMode::Input,
                    },
                    TestPin {
                        gpio: 5,
                        mode: TestMode::Analog,
                    },
                    TestPin {
                        gpio: 6,
                        mode: TestMode::Output,
                    },
                    TestPin {
                        gpio: 7,
                        mode: TestMode::Pwm,
                    },
                ],
            )
            .unwrap(),
        )
        .unwrap();
        let fqbn = profile_fqbn("xiao-esp32s3").unwrap();
        let firmware = tempfile::tempdir().unwrap();
        let result = compile(path, &fqbn, Some(firmware.path())).unwrap();
        assert!(result.success, "{}", result.stderr);
        let target = root.path().join("cached");
        publish_firmware(root.path(), &target, "xiao-build", firmware.path()).unwrap();
        assert!(cached_firmware(&target, "xiao-build"));
        assert!(!cached_firmware(&target, "different-build"));
        fs::remove_file(target.join(FIRMWARE_FILES[0])).unwrap();
        assert!(!cached_firmware(&target, "xiao-build"));
    }

    #[test]
    #[ignore = "Benötigt Arduino CLI und den ESP32-Core"]
    fn generated_live_test_compiles_for_every_new_board() {
        let pin = |gpio, mode| TestPin { gpio, mode };
        let cases = [
            ("esp32-devkit-v1", "", vec![pin(4, TestMode::Touch), pin(25, TestMode::Dac), pin(34, TestMode::Analog), pin(18, TestMode::Pwm), pin(19, TestMode::Output), pin(21, TestMode::Pullup)]),
            ("esp32c3-supermini", "CDCOnBoot=cdc", vec![pin(0, TestMode::Analog), pin(5, TestMode::Pwm), pin(6, TestMode::Output), pin(7, TestMode::Pullup)]),
            ("esp32c6-devkitc1", "CDCOnBoot=cdc", vec![pin(0, TestMode::Analog), pin(10, TestMode::Pwm), pin(11, TestMode::Output), pin(18, TestMode::Input)]),
            ("waveshare-n8r8", "USBMode=hwcdc,CDCOnBoot=cdc", vec![pin(4, TestMode::Analog), pin(5, TestMode::Pwm)]),
        ];
        for (board, options, pins) in cases {
            let root = tempfile::tempdir().unwrap();
            let folder = root.path().join("OpenMCILiveTest");
            fs::create_dir(&folder).unwrap();
            let path = folder.join("OpenMCILiveTest.ino");
            fs::write(&path, pin_sketch(board, &pins).unwrap()).unwrap();
            let fqbn = with_options(&profile_fqbn(board).unwrap(), options);
            assert_eq!(options, board_pins(board).unwrap().usb_options);
            let result = compile(path, &fqbn, None).unwrap();
            assert!(result.success, "{board}: {}", result.stderr);
        }
    }

    #[test]
    fn accepts_only_valid_pin_packets() {
        assert_eq!(parse_sample(b"CS_PIN,1,d,1\r").unwrap().value, 1);
        assert_eq!(parse_sample(b"CS_PIN,2,a,4095").unwrap().kind, 'a');
        for line in [
            "CS_PIN,2,d,2",
            "CS_PIN,2,a,4096",
            "CS_PIN,49,d,1",
            "CS_PIN,1,d,1,x",
            "boot log",
        ] {
            assert!(parse_sample(line.as_bytes()).is_none());
        }
    }

    #[test]
    fn validates_output_feedback() {
        let batch = LineBuffer::default()
            .push(b"CS_ARMED,1\nCS_OUT,4,D,-1\nCS_OUT,5,P,4095\nCS_OUT,6,D,2\n");
        assert_eq!(batch.armed, Some(true));
        assert_eq!(batch.outputs.len(), 2);
        assert_eq!(batch.outputs[0].value, None);
        assert_eq!(batch.outputs[1].value, Some(4095));
    }

    #[test]
    fn shares_split_serial_lines_between_monitor_and_pin_reader() {
        let mut buffer = LineBuffer::default();
        assert!(buffer.push(b"Start").lines.is_empty());
        let batch = buffer.push(b"meldung\r\nCS_PIN,2,a,");
        assert_eq!(batch.lines, ["Startmeldung"]);
        assert!(batch.samples.is_empty());
        let batch = buffer.push(b"4095\r\n");
        assert_eq!(batch.lines, ["CS_PIN,2,a,4095"]);
        assert_eq!(batch.samples[0].value, 4095);
    }
}
