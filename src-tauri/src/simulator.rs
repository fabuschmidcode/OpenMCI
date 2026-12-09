// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

//! Runs a program in Espressif's simulator (QEMU) instead of on a board. Programs made with
//! Arduino also get a small bridge (`simulator.cpp`), so that pins can be seen and set.

use crate::{addons, arduino, describe, firmware, hidden_command, idf, sketch_path, BuildResult};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Stdio},
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::Emitter;

const BRIDGE: &str = include_str!("simulator.cpp");
const BRIDGE_FILE: &str = "core_studio_simulator.cpp";
/// Work folders that are kept, each with a complete build.
const KEPT: usize = 4;
static BUILD: Mutex<()> = Mutex::new(());
static RUNS: AtomicU32 = AtomicU32::new(0);

struct Running {
    run: u32,
    child: Child,
    input: ChildStdin,
    /// Sets pins; only there once the program asked for one.
    pins: Arc<Mutex<Option<TcpStream>>>,
}

#[derive(Default)]
pub struct Simulator(Mutex<Option<Running>>);

impl Simulator {
    pub fn stop(&self) {
        let running = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take();
        if let Some(mut running) = running {
            let _ = running.child.kill();
            let _ = running.child.wait();
        }
    }

    /// Forgets a run that ended on its own. False if it was stopped or replaced before.
    fn ended(&self, run: u32) -> bool {
        let mut current = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if current.as_ref().is_none_or(|running| running.run != run) {
            return false;
        }
        if let Some(mut running) = current.take() {
            let _ = running.child.wait();
        }
        true
    }
}

/// What the page is told while a program runs.
#[derive(Clone, Serialize, Default)]
struct Event {
    run: u32,
    /// Text of the serial port.
    text: String,
    /// Lines `<pin> <kind> <value>` from the bridge.
    pins: Vec<String>,
    /// Set once, when the simulator ended on its own.
    ended: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Chip {
    Esp32,
    Esp32S3,
    Esp32C3,
}

impl Chip {
    /// The chip an image is made for, from its header.
    fn of_image(image: &[u8]) -> Result<Self, String> {
        if image.len() < 24 || image[0] != 0xE9 {
            return Err("Der Build enthält kein Programm für einen ESP.".into());
        }
        match u16::from_le_bytes([image[12], image[13]]) {
            0 => Ok(Self::Esp32),
            5 => Ok(Self::Esp32C3),
            9 => Ok(Self::Esp32S3),
            _ => Err("Der Simulator kennt nur ESP32, ESP32-S3 und ESP32-C3.".into()),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Esp32 => "esp32",
            Self::Esp32S3 => "esp32s3",
            Self::Esp32C3 => "esp32c3",
        }
    }

    /// Fuses of a chip with revision 3 (ESP32) or 0.3.
    fn fuses(self) -> Vec<u8> {
        let (size, at, value) = if self == Self::Esp32 { (124, 13, 0x80) } else { (1024, 38, 0x0C) };
        let mut fuses = vec![0; size];
        fuses[at] = value;
        if self == Self::Esp32 {
            fuses[22] = 0x10;
        }
        fuses
    }

    fn part(self) -> &'static addons::Part {
        match self {
            Self::Esp32C3 => &addons::QEMU_RISCV,
            _ => &addons::QEMU_XTENSA,
        }
    }
}

/// The images of `flash_args` with their offsets, and the size of the flash in bytes.
fn flash_layout(flash_args: &str) -> Result<(Vec<(usize, String)>, usize), String> {
    let mut images = Vec::new();
    let mut size = 4;
    for line in flash_args.lines() {
        let words: Vec<_> = line.split_whitespace().collect();
        if let [offset, file] = words[..] {
            if let Some(Ok(offset)) = offset.strip_prefix("0x").map(|digits| usize::from_str_radix(digits, 16)) {
                images.push((offset, file.replace('\\', "/")));
                continue;
            }
        }
        for pair in words.windows(2) {
            if pair[0] == "--flash-size" || pair[0] == "--flash_size" {
                size = pair[1].trim_end_matches("MB").parse().unwrap_or(size);
            }
        }
    }
    if images.is_empty() {
        return Err("Der Build nennt keine Abbilder für den Simulator.".into());
    }
    images.sort();
    // The simulator only knows these sizes.
    let size = [2, 4, 8, 16].into_iter().find(|known| *known >= size).unwrap_or(16);
    Ok((images, size * 1024 * 1024))
}

/// Newer programs for the ESP32-S3 wait at the start for a clock the simulator does not have.
/// Takes out this one jump and corrects the checksums of the image.
fn skip_clock_wait(image: &mut [u8]) {
    /// memw; l32i.n a8, a3, 0; bbci a8, 24, <back>
    const WAIT: [u8; 8] = [0xC0, 0x20, 0x00, 0x88, 0x03, 0x87, 0x78, 0xF7];
    const NOP: [u8; 3] = [0xF0, 0x20, 0x00];
    let mut places = image.windows(WAIT.len()).enumerate().filter(|(_, bytes)| *bytes == WAIT).map(|(at, _)| at + 5);
    let (Some(at), None) = (places.next(), places.next()) else {
        return;
    };
    let mut end = 24;
    for _ in 0..image[1] {
        let Some(length) = image.get(end + 4..end + 8) else {
            return;
        };
        end += 8 + u32::from_le_bytes([length[0], length[1], length[2], length[3]]) as usize;
    }
    let sum = end / 16 * 16 + 15;
    let hashed = image[23] == 1;
    if at >= end || image.len() < sum + 1 + if hashed { 32 } else { 0 } {
        return;
    }
    for (index, byte) in NOP.into_iter().enumerate() {
        image[sum] ^= image[at + index] ^ byte;
        image[at + index] = byte;
    }
    if hashed {
        let hash = Sha256::digest(&image[..=sum]);
        image[sum + 1..sum + 33].copy_from_slice(&hash);
    }
}

/// Puts the images of a build together to the content of the flash memory.
fn flash_image(build: &Path) -> Result<(Chip, Vec<u8>), String> {
    let (images, size) = flash_layout(&fs::read_to_string(build.join("flash_args")).map_err(describe)?)?;
    let mut flash = vec![0xFF; size];
    let mut chip = None;
    for (offset, file) in images {
        let mut image = fs::read(build.join(&file)).map_err(|error| format!("{file}: {error}"))?;
        // The first image is the bootloader.
        let chip = match chip {
            Some(chip) => chip,
            None => *chip.insert(Chip::of_image(&image)?),
        };
        if chip == Chip::Esp32S3 && image.first() == Some(&0xE9) {
            skip_clock_wait(&mut image);
        }
        flash
            .get_mut(offset..offset + image.len())
            .ok_or("Das Programm ist grösser als der Flash-Speicher.")?
            .copy_from_slice(&image);
    }
    Ok((chip.ok_or("Der Build ist leer.")?, flash))
}

/// What has to be different in a build for the simulator: it cannot read the flash with four
/// lines at once, and it shows the first UART instead of the USB port of the chip.
fn build_arguments() -> impl Iterator<Item = std::ffi::OsString> {
    [
        "build.flash_mode=dio",
        "build.boot=dio",
        "build.memory_type=dio_qspi",
        "build.cdc_on_boot=0",
        "compiler.c.elf.extra_flags=-Wl,--wrap=analogWrite -Wl,--wrap=ledcWrite",
    ]
    .into_iter()
    .flat_map(|property| ["--build-property".into(), property.into()])
}

/// Compiles a sketch together with the bridge. Returns the folder with the images.
fn build_sketch(archive: &Path, path: &Path, fqbn: &str) -> Result<(BuildResult, PathBuf), String> {
    let folder = sketch_path(path)?;
    if !path.is_file() {
        return Err("Die Sketch-Datei fehlt.".into());
    }
    if !fqbn.starts_with("esp32:") {
        return Err("Der Simulator kennt nur ESP32, ESP32-S3 und ESP32-C3.".into());
    }
    let plan = firmware::ArduinoPlan::new(folder, fqbn)?;
    let work = firmware::work_folder(archive, "simulator", &format!("{}|{}", folder.display(), plan.fqbn));
    let copy = work.join(folder.file_name().ok_or("Ungültiger Sketchordner.")?);
    firmware::mirror_idf_project(folder, &copy, true).map_err(describe)?;
    fs::write(copy.join(BRIDGE_FILE), BRIDGE).map_err(describe)?;
    let sketch = copy.join(path.file_name().ok_or("Ungültiger Sketchname.")?);
    let build = work.join("build");
    let arguments: Vec<_> = plan.arguments.into_iter().chain(build_arguments()).collect();
    let mut result = arduino::compile_in(&plan.env, sketch, &plan.fqbn, Some(&build), &arguments, &plan.libraries)?;
    for text in [&mut result.stdout, &mut result.stderr] {
        *text = text.replace(copy.to_string_lossy().as_ref(), folder.to_string_lossy().as_ref());
    }
    let _ = prune(work.parent().unwrap_or(&work), KEPT);
    Ok((result, build))
}

/// Removes the work folders that were not used for the longest time.
fn prune(work: &Path, keep: usize) -> std::io::Result<()> {
    let mut folders = Vec::new();
    for entry in fs::read_dir(work)? {
        let entry = entry?;
        let used = fs::metadata(entry.path().join("build/flash_args")).and_then(|file| file.modified());
        folders.push((used.unwrap_or_else(|_| std::time::SystemTime::now()), entry.path()));
    }
    folders.sort_unstable_by(|left, right| right.cmp(left));
    for (_, folder) in folders.into_iter().skip(keep) {
        fs::remove_dir_all(folder)?;
    }
    Ok(())
}

/// A file name inside a `-drive` option, where a comma would start the next one.
fn drive(file: &Path, rest: &str) -> String {
    format!("file={},{rest}", file.to_string_lossy().replace(',', ",,"))
}

fn qemu_arguments(chip: Chip, flash: &Path, fuses: &Path, pins: u16) -> Vec<String> {
    let name = chip.name();
    let memory: &[&str] = match chip {
        Chip::Esp32 => &["-m", "4M"],
        Chip::Esp32S3 => &["-m", "32M"],
        Chip::Esp32C3 => &[],
    };
    let mut arguments: Vec<String> = ["-M", name].iter().chain(memory).map(|text| (*text).to_owned()).collect();
    arguments.extend([
        "-drive".into(),
        drive(flash, "if=mtd,format=raw"),
        "-drive".into(),
        drive(fuses, "if=none,format=raw,id=efuse"),
        "-global".into(),
        format!("driver=nvram.{name}.efuse,property=drive,value=efuse"),
        "-global".into(),
        format!("driver=timer.{name}.timg,property=wdt_disable,value=true"),
        "-chardev".into(),
        format!("socket,id=pins,host=127.0.0.1,port={pins}"),
    ]);
    // No window, no control console and no network.
    for text in ["-display", "none", "-monitor", "none", "-nic", "none", "-serial", "stdio", "-serial", "chardev:pins"] {
        arguments.push(text.into());
    }
    arguments
}

/// Takes the text out of `bytes` and leaves an incomplete character at the end for the next time.
fn take_text(bytes: &mut Vec<u8>) -> String {
    let complete = match std::str::from_utf8(bytes) {
        Ok(_) => bytes.len(),
        Err(error) if error.error_len().is_none() => error.valid_up_to(),
        Err(_) => bytes.len(),
    };
    let taken: Vec<u8> = bytes.drain(..complete).collect();
    String::from_utf8_lossy(&taken).into_owned()
}

/// Takes the complete lines out of `bytes`.
fn take_lines(bytes: &mut Vec<u8>) -> Vec<String> {
    let Some(end) = bytes.iter().rposition(|byte| *byte == b'\n') else {
        return Vec::new();
    };
    let taken: Vec<u8> = bytes.drain(..=end).collect();
    String::from_utf8_lossy(&taken).lines().map(str::to_owned).collect()
}

/// Waits for the connection of the simulator that was just started.
fn accept(listener: &TcpListener) -> Option<TcpStream> {
    listener.set_nonblocking(true).ok()?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(20) {
        if let Ok((stream, _)) = listener.accept() {
            stream.set_nonblocking(false).ok()?;
            return Some(stream);
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    None
}

/// Starts the simulator with a finished build and reports everything to `emit`.
fn start(
    simulator: &Arc<Simulator>,
    build: &Path,
    emit: impl Fn(Event) + Send + Clone + 'static,
) -> Result<u32, String> {
    let (chip, flash) = flash_image(build)?;
    let program = addons::program(chip.part()).ok_or("Der Simulator ist noch nicht installiert.")?;
    simulator.stop();
    // The files belong to this run alone: the simulator writes into them.
    let folder = tempfile::tempdir().map_err(describe)?;
    let (flash_file, fuse_file) = (folder.path().join("flash.bin"), folder.path().join("efuse.bin"));
    fs::write(&flash_file, flash).map_err(describe)?;
    fs::write(&fuse_file, chip.fuses()).map_err(describe)?;
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(describe)?;
    let port = listener.local_addr().map_err(describe)?.port();
    let mut child = hidden_command(program.into())
        .args(qemu_arguments(chip, &flash_file, &fuse_file, port))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(describe)?;
    let run = RUNS.fetch_add(1, Ordering::Relaxed) + 1;
    let pipes = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let (Some(input), Some(mut output), Some(mut errors)) = pipes else {
        let _ = child.kill();
        return Err("Der Simulator konnte nicht gestartet werden.".into());
    };
    let pins = Arc::new(Mutex::new(None));
    let running = Running { run, child, input, pins: pins.clone() };
    *simulator.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(running);

    let report = emit.clone();
    std::thread::spawn(move || {
        let Some(mut stream) = accept(&listener) else {
            return;
        };
        *pins.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = stream.try_clone().ok();
        let (mut waiting, mut buffer) = (Vec::new(), [0; 4096]);
        while let Ok(length @ 1..) = stream.read(&mut buffer) {
            waiting.extend_from_slice(&buffer[..length]);
            let lines = take_lines(&mut waiting);
            if !lines.is_empty() {
                report(Event { run, pins: lines, ..Event::default() });
            }
        }
    });
    let messages = std::thread::spawn(move || {
        let mut text = String::new();
        let _ = errors.read_to_string(&mut text);
        text
    });
    let simulator = simulator.clone();
    std::thread::spawn(move || {
        // Holds the files until the simulator has ended.
        let folder = folder;
        let (mut waiting, mut buffer) = (Vec::new(), vec![0; 16384]);
        while let Ok(length @ 1..) = output.read(&mut buffer) {
            waiting.extend_from_slice(&buffer[..length]);
            let text = take_text(&mut waiting);
            if !text.is_empty() {
                emit(Event { run, text, ..Event::default() });
            }
            // A program that prints without a pause must not flood the window.
            std::thread::sleep(Duration::from_millis(25));
        }
        let messages = messages.join().unwrap_or_default();
        if simulator.ended(run) {
            let last = messages.lines().rfind(|line| !line.trim().is_empty()).unwrap_or_default();
            emit(Event { run, ended: Some(last.to_owned()), ..Event::default() });
        }
        drop(folder);
    });
    Ok(run)
}

#[derive(Serialize)]
pub struct Started {
    #[serde(flatten)]
    result: BuildResult,
    /// Number of the run, if the program was started.
    run: Option<u32>,
}

/// Compiles the program of a project for the simulator and starts it there.
#[tauri::command]
pub async fn start_simulator(
    app: tauri::AppHandle,
    path: PathBuf,
    board: Option<String>,
    simulator: tauri::State<'_, Arc<Simulator>>,
) -> Result<Started, String> {
    let simulator = simulator.inner().clone();
    let archive = firmware::archive_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = BUILD.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let emit = move |event: Event| {
            let _ = app.emit("simulator", event);
        };
        let finish = |result: BuildResult, build: &Path| {
            let run = if result.success { Some(start(&simulator, build, emit)?) } else { None };
            Ok(Started { result, run })
        };
        match board {
            Some(board) => {
                let (result, build) = build_sketch(&archive, &path, &crate::profile_fqbn(&board)?)?;
                finish(result, &build)
            }
            None => {
                let root = idf::project_root(&path).ok_or("Kein ESP-IDF-Projekt.")?;
                let chip = crate::read_settings(&root)?.idf_chip;
                if !["esp32", "esp32s3", "esp32c3"].contains(&chip.as_str()) {
                    return Err("Der Simulator kennt nur ESP32, ESP32-S3 und ESP32-C3.".into());
                }
                let (result, build) = firmware::build_idf(&archive, &path, &chip)?;
                finish(result, &build.build_dir)
            }
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn stop_simulator(simulator: tauri::State<'_, Arc<Simulator>>) -> Result<(), String> {
    let simulator = simulator.inner().clone();
    tauri::async_runtime::spawn_blocking(move || simulator.stop()).await.map_err(|error| error.to_string())
}

/// Sends text to the serial port of the simulated chip.
#[tauri::command]
pub fn write_simulator(text: String, simulator: tauri::State<'_, Arc<Simulator>>) -> Result<(), String> {
    let mut current = simulator.0.lock().map_err(|error| error.to_string())?;
    let running = current.as_mut().ok_or("Im Simulator läuft kein Programm.")?;
    running.input.write_all(text.as_bytes()).and_then(|()| running.input.flush()).map_err(describe)
}

/// Sets the value the program reads at a pin.
#[tauri::command]
pub fn set_simulator_pin(pin: u8, value: u16, simulator: tauri::State<'_, Arc<Simulator>>) -> Result<(), String> {
    let current = simulator.0.lock().map_err(|error| error.to_string())?;
    let running = current.as_ref().ok_or("Im Simulator läuft kein Programm.")?;
    let mut pins = running.pins.lock().map_err(|error| error.to_string())?;
    let stream = pins.as_mut().ok_or("Das Programm benutzt noch keine Pins.")?;
    stream.write_all(format!("{pin} {value}\n").as_bytes()).map_err(describe)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_layout_of_both_frameworks() {
        let arduino = "--flash-mode dio --flash-freq 80m --flash-size 8MB  \n0x1000 A.ino.bootloader.bin  \n0x10000 A.ino.bin \n";
        assert_eq!(
            flash_layout(arduino).unwrap(),
            (vec![(0x1000, "A.ino.bootloader.bin".into()), (0x10000, "A.ino.bin".into())], 8 << 20)
        );
        let idf = "--flash_mode dio --flash_freq 80m --flash_size 2MB\n0x0 bootloader/bootloader.bin\n0x10000 blink.bin\n";
        assert_eq!(flash_layout(idf).unwrap().1, 2 << 20);
        assert_eq!(flash_layout("--flash_size 32MB\n0x0 a.bin").unwrap().1, 16 << 20);
        assert!(flash_layout("--flash_mode dio").is_err());
    }

    fn header(chip: u8) -> Vec<u8> {
        let mut image = vec![0; 32];
        image[0] = 0xE9;
        image[12] = chip;
        image
    }

    #[test]
    fn puts_the_images_at_their_place() {
        let build = tempfile::tempdir().unwrap();
        fs::write(build.path().join("flash_args"), "--flash_size 4MB\n0x10000 app.bin\n0x1000 boot.bin\n").unwrap();
        fs::write(build.path().join("boot.bin"), header(0)).unwrap();
        fs::write(build.path().join("app.bin"), b"Programm").unwrap();
        let (chip, flash) = flash_image(build.path()).unwrap();
        assert_eq!((chip, flash.len()), (Chip::Esp32, 4 << 20));
        assert_eq!((flash[0x1000], flash[0x0FFF]), (0xE9, 0xFF));
        assert_eq!(&flash[0x10000..0x10008], b"Programm");

        fs::write(build.path().join("boot.bin"), header(13)).unwrap();
        assert!(flash_image(build.path()).unwrap_err().contains("ESP32-S3"));
        fs::write(build.path().join("boot.bin"), header(0)).unwrap();
        fs::write(build.path().join("app.bin"), vec![0; 5 << 20]).unwrap();
        assert!(flash_image(build.path()).unwrap_err().contains("Flash-Speicher"));
    }

    #[test]
    fn takes_out_the_clock_wait_and_keeps_the_checksums_right() {
        let code = [1, 2, 3, 4, 0xC0, 0x20, 0x00, 0x88, 0x03, 0x87, 0x78, 0xF7, 5, 6, 7, 8];
        let mut image = vec![0; 24];
        image[0] = 0xE9;
        image[1] = 1;
        image[23] = 1;
        image.extend([0; 4]);
        image.extend((code.len() as u32).to_le_bytes());
        image.extend(code);
        image.resize(64, 0);
        image[63] = code.iter().fold(0xEF, |sum, byte| sum ^ byte);
        let hash = Sha256::digest(&image);
        image.extend_from_slice(&hash);

        let before = image.clone();
        skip_clock_wait(&mut image);
        assert_eq!(&image[41..44], &[0xF0, 0x20, 0x00]);
        assert_eq!(image[63], image[32..48].iter().fold(0xEF, |sum, byte| sum ^ byte));
        assert_eq!(&image[64..], Sha256::digest(&image[..64]).as_slice());

        // Programs without it, or where it is not certain, stay as they are.
        let mut other = before.clone();
        other[41] = 0;
        let expected = other.clone();
        skip_clock_wait(&mut other);
        assert_eq!(other, expected);
        let mut short = before[..50].to_vec();
        skip_clock_wait(&mut short);
        assert_eq!(short, before[..50]);
    }

    #[test]
    fn text_is_cut_between_characters_and_lines() {
        let mut bytes = "Grüsse".as_bytes()[..3].to_vec();
        assert_eq!(take_text(&mut bytes), "Gr");
        bytes.extend(&"Grüsse".as_bytes()[3..]);
        assert_eq!(take_text(&mut bytes), "üsse");
        let mut bytes = vec![0xFF, b'a'];
        assert_eq!(take_text(&mut bytes), "\u{FFFD}a");
        let mut bytes = b"5 O 1\n4 U 0\n12 ".to_vec();
        assert_eq!(take_lines(&mut bytes), ["5 O 1", "4 U 0"]);
        assert_eq!(bytes, b"12 ");
        assert!(take_lines(&mut bytes).is_empty());
    }

    #[test]
    fn the_simulator_gets_no_network_and_no_split_file_names() {
        let arguments = qemu_arguments(Chip::Esp32C3, Path::new("C:/a,b/flash.bin"), Path::new("C:/e.bin"), 5000);
        assert!(arguments.contains(&"file=C:/a,,b/flash.bin,if=mtd,format=raw".to_owned()));
        assert!(arguments.windows(2).any(|pair| pair == ["-nic", "none"]));
        assert!(arguments.windows(2).any(|pair| pair == ["-display", "none"]));
        assert_eq!(arguments[1], "esp32c3");
    }

    /// Builds a sketch and runs it: `cargo test -- --ignored real_simulator`.
    #[test]
    #[ignore]
    fn real_simulator_runs_sketches_and_switches_pins() {
        let temp = tempfile::tempdir().unwrap();
        let folder = temp.path().join("Sim Test").join("SimTest");
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("SimTest.ino");
        fs::write(
            &path,
            "void setup() { Serial.begin(115200); pinMode(4, INPUT_PULLUP); pinMode(5, OUTPUT); Serial.println(\"Grüezi\"); }\n\
             void loop() { digitalWrite(5, !digitalRead(5)); analogWrite(6, analogRead(1) / 16); \
             Serial.printf(\"Taste %d Regler %d\\n\", digitalRead(4), analogRead(1)); \
             while (Serial.available()) Serial.printf(\"Echo %c\\n\", Serial.read()); delay(200); }\n",
        )
        .unwrap();
        let archive = temp.path().join("Firmware-Builds");
        for board in ["esp32:esp32:esp32", "esp32:esp32:XIAO_ESP32S3", "esp32:esp32:esp32c3"] {
            let (result, build) = build_sketch(&archive, &path, board).unwrap();
            assert!(result.success, "{board}: {}", result.stderr);
            let simulator = Arc::new(Simulator::default());
            let (sender, events) = std::sync::mpsc::channel();
            let run = start(&simulator, &build, move |event| drop(sender.send(event))).unwrap();
            let (mut text, mut pins) = (String::new(), Vec::new());
            let mut wait_for = |what: &str| {
                let begin = Instant::now();
                while !text.contains(what) && !pins.iter().any(|line| line == what) {
                    assert!(begin.elapsed() < Duration::from_secs(60), "{board}: «{what}» fehlt in {text} {pins:?}");
                    if let Ok(event) = events.recv_timeout(Duration::from_secs(1)) {
                        assert_eq!(event.run, run);
                        assert!(event.ended.is_none(), "{board}: {:?}", event.ended);
                        text += &event.text;
                        pins.extend(event.pins);
                    }
                }
            };
            for what in ["Grüezi", "Taste 1 Regler 0", "5 O 1", "4 U 1"] {
                wait_for(what);
            }
            {
                let mut current = simulator.0.lock().unwrap();
                let running = current.as_mut().unwrap();
                running.pins.lock().unwrap().as_mut().unwrap().write_all(b"4 0\n1 2048\n").unwrap();
                running.input.write_all(b"Z").unwrap();
                running.input.flush().unwrap();
            }
            for what in ["Taste 0 Regler 2048", "6 W 128", "Echo Z"] {
                wait_for(what);
            }
            simulator.stop();
            assert!(simulator.0.lock().unwrap().is_none());
        }

        fs::write(&path, "void setup() { gibtEsNicht(); }\nvoid loop() {}\n").unwrap();
        let (result, _) = build_sketch(&archive, &path, "esp32:esp32:esp32").unwrap();
        assert!(!result.success);
        // Windows may shorten the folder of the test, so only the file name is certain.
        assert!(result.stderr.contains("SimTest.ino:1:16: error"), "{}", result.stderr);
        assert!(!folder.join(BRIDGE_FILE).exists(), "Der Projektordner bleibt sauber");
    }
}
