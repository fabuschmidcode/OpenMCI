// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Catalogue of common sensors, displays and motors, and the header generated from the chosen ones.
import { layoutFor, pinSupports, type Pins } from "./board-pins.ts";
import { hasTasks, type Generator } from "./generator.ts";

/** What a pin must be able to do. */
export type Need = "output" | "pwm" | "input" | "pullup" | "analog" | "sda" | "scl";
type Option = { key: string; label: string; value: number | boolean; min?: number; max?: number };
type Fields = { pins: Record<string, number>; options: Record<string, number | boolean> };

export type PartType = {
  name: string; group: string; text: string;
  signals: { key: string; label: string; need: Need }[];
  options?: Option[];
  /** Names in the library catalogue. */
  libraries?: string[];
  includes?: string[];
  /** Where the remaining wires go. */
  wiring: string[];
  /** Danger for the board or a common mistake. */
  note?: string;
  struct: string; code: string[]; arguments(part: Fields): string[];
  /** Lines for loop(). */
  example(name: string): string[];
};

/** A part of the sketch, as it is saved in the project file. */
export type PartEntry = { type: string; name: string; pins: Record<string, number>; options: Record<string, number | boolean> };

const i2c: PartType["signals"] = [{ key: "sda", label: "SDA", need: "sda" }, { key: "scl", label: "SCL", need: "scl" }];
const power3 = ["VCC an 3,3 V", "GND an GND"];
const switching = (struct: string) => [
  `struct ${struct} {`,
  "  uint8_t pin; bool inverted; bool state = false;",
  `  ${struct}(uint8_t pin, bool inverted) : pin(pin), inverted(inverted) {}`,
  "  bool begin() { digitalWrite(pin, inverted ? HIGH : LOW); pinMode(pin, OUTPUT); set(false); return true; }",
  "  void set(bool on) { state = on; digitalWrite(pin, on != inverted ? HIGH : LOW); }",
  "  void on() { set(true); }",
  "  void off() { set(false); }",
  "  void toggle() { set(!state); }",
  "};"];

export const partTypes: Record<string, PartType> = {
  led: { name: "LED", group: "Licht", text: "Ein und aus.", signals: [{ key: "pin", label: "Pin", need: "output" }],
    wiring: ["langes Bein über 220–330 Ω an den Pin", "kurzes Bein an GND"],
    struct: "Led", code: switching("Led"), arguments: ({ pins }) => [`${pins.pin}`, "false"],
    example: name => [`${name}.toggle();`, "delay(500);"] },
  dimmer: { name: "LED dimmbar", group: "Licht", text: "Helligkeit von 0 bis 100 %.", signals: [{ key: "pin", label: "Pin", need: "pwm" }],
    wiring: ["langes Bein über 220–330 Ω an den Pin", "kurzes Bein an GND"],
    struct: "Dimmer", code: [
      "struct Dimmer {",
      "  uint8_t pin;",
      "  explicit Dimmer(uint8_t pin) : pin(pin) {}",
      "  bool begin() { pinMode(pin, OUTPUT); percent(0); return true; }",
      "  void percent(int value) { analogWrite(pin, constrain(value, 0, 100) * 255 / 100); }",
      "};"], arguments: ({ pins }) => [`${pins.pin}`],
    example: name => [`${name}.percent(30);`] },
  pixels: { name: "LED-Streifen (WS2812)", group: "Licht", text: "Farbige, einzeln steuerbare LEDs, auch «NeoPixel».", signals: [{ key: "pin", label: "DIN", need: "output" }],
    options: [{ key: "count", label: "Anzahl LEDs", value: 8, min: 1, max: 1000 }],
    libraries: ["Adafruit NeoPixel"], includes: ["<Adafruit_NeoPixel.h>"],
    wiring: ["5V an 5 V", "GND an GND"], note: "Mehr als etwa 10 LEDs brauchen ein eigenes 5-V-Netzteil. Verbinde dessen GND mit dem GND des Boards.",
    struct: "Pixels", code: [
      "struct Pixels {",
      "  Adafruit_NeoPixel strip;",
      "  Pixels(uint8_t pin, uint16_t count) : strip(count, pin, NEO_GRB + NEO_KHZ800) {}",
      "  bool begin() { strip.begin(); strip.setBrightness(60); strip.show(); return true; }",
      "  void set(uint16_t index, uint8_t red, uint8_t green, uint8_t blue) { strip.setPixelColor(index, red, green, blue); strip.show(); }",
      "  void all(uint8_t red, uint8_t green, uint8_t blue) { strip.fill(strip.Color(red, green, blue)); strip.show(); }",
      "};"], arguments: ({ pins, options }) => [`${pins.pin}`, `${options.count}`],
    example: name => [`${name}.all(255, 120, 0);`] },
  relay: { name: "Relais", group: "Schalten und bewegen", text: "Schaltet ein anderes Gerät.", signals: [{ key: "pin", label: "IN", need: "output" }],
    options: [{ key: "inverted", label: "Schaltet bei LOW (bei den meisten Modulen)", value: true }],
    wiring: ["VCC an 5 V (oder 3,3 V, je nach Modul)", "GND an GND"], note: "Netzspannung (230 V) ist lebensgefährlich. Nimm nur Kleinspannung, alles andere gehört in die Hände einer Fachperson.",
    struct: "Relay", code: switching("Relay"), arguments: ({ pins, options }) => [`${pins.pin}`, `${options.inverted}`],
    example: name => [`${name}.on();`, "delay(1000);", `${name}.off();`, "delay(1000);"] },
  servo: { name: "Servo", group: "Schalten und bewegen", text: "Dreht auf einen Winkel von 0 bis 180 Grad, zum Beispiel SG90.", signals: [{ key: "pin", label: "Signal (orange)", need: "pwm" }],
    wiring: ["rot an 5 V", "braun an GND"], note: "Ein Servo zieht viel Strom. Startet das Board dabei neu, gib dem Servo ein eigenes 5-V-Netzteil mit gemeinsamem GND.",
    struct: "ServoMotor", code: [
      "#if !defined(ARDUINO_ARCH_ESP32)",
      "#include <Servo.h>",
      "#endif",
      "struct ServoMotor {",
      "  uint8_t pin;",
      "  explicit ServoMotor(uint8_t pin) : pin(pin) {}",
      "#if defined(ARDUINO_ARCH_ESP32)",
      "  bool begin() { return ledcAttach(pin, 50, 14); }",
      "  void angle(int degrees) { ledcWrite(pin, (500 + constrain(degrees, 0, 180) * 2000UL / 180) * 16384UL / 20000UL); }",
      "#else",
      "  Servo servo;",
      "  bool begin() { servo.attach(pin); return true; }",
      "  void angle(int degrees) { servo.write(constrain(degrees, 0, 180)); }",
      "#endif",
      "};"], arguments: ({ pins }) => [`${pins.pin}`],
    example: name => [`${name}.angle(90);`] },
  motor: { name: "Motor mit Treiber", group: "Schalten und bewegen", text: "Gleichstrommotor an einem Treiber mit zwei Eingängen, zum Beispiel DRV8833 oder L9110.",
    signals: [{ key: "a", label: "IN1", need: "pwm" }, { key: "b", label: "IN2", need: "pwm" }],
    wiring: ["Motor an den Ausgängen des Treibers", "GND des Treibers an GND des Boards", "Versorgung des Treibers nach Motor"], note: "Schliesse einen Motor nie direkt an einen Pin an.",
    struct: "Motor", code: [
      "struct Motor {",
      "  uint8_t a, b;",
      "  Motor(uint8_t a, uint8_t b) : a(a), b(b) {}",
      "  bool begin() { pinMode(a, OUTPUT); pinMode(b, OUTPUT); stop(); return true; }",
      "  // -100 (rückwärts) bis 100 (vorwärts)",
      "  void speed(int percent) {",
      "    const int value = constrain(abs(percent), 0, 100) * 255 / 100;",
      "    analogWrite(a, percent > 0 ? value : 0);",
      "    analogWrite(b, percent < 0 ? value : 0);",
      "  }",
      "  void stop() { speed(0); }",
      "};"], arguments: ({ pins }) => [`${pins.a}`, `${pins.b}`],
    example: name => [`${name}.speed(60);`] },
  buzzer: { name: "Summer (passiv)", group: "Schalten und bewegen", text: "Spielt Töne.", signals: [{ key: "pin", label: "Pin", need: "pwm" }],
    wiring: ["Minus an GND"],
    struct: "Buzzer", code: [
      "struct Buzzer {",
      "  uint8_t pin;",
      "  explicit Buzzer(uint8_t pin) : pin(pin) {}",
      "  bool begin() { pinMode(pin, OUTPUT); return true; }",
      "  void play(unsigned int hertz, unsigned long milliseconds) { tone(pin, hertz, milliseconds); }",
      "  void stop() { noTone(pin); }",
      "};"], arguments: ({ pins }) => [`${pins.pin}`],
    example: name => [`${name}.play(440, 200);`, "delay(1000);"] },
  button: { name: "Taster", group: "Eingabe", text: "Erkennt jeden Druck genau einmal (entprellt).", signals: [{ key: "pin", label: "Pin", need: "pullup" }],
    wiring: ["anderes Bein an GND", "kein Widerstand nötig"],
    struct: "Button", code: [
      "struct Button {",
      "  uint8_t pin; bool stable = false, last = false, fresh = false; unsigned long since = 0;",
      "  explicit Button(uint8_t pin) : pin(pin) {}",
      "  bool begin() { pinMode(pin, INPUT_PULLUP); return true; }",
      "  // Ist er gerade gedrückt?",
      "  bool down() {",
      "    const bool now = digitalRead(pin) == LOW;",
      "    if (now != last) { last = now; since = millis(); }",
      "    if (now != stable && millis() - since >= 30) { stable = now; fresh = now; }",
      "    return stable;",
      "  }",
      "  // Wurde er seit der letzten Frage gedrückt?",
      "  bool pressed() { down(); const bool result = fresh; fresh = false; return result; }",
      "};"], arguments: ({ pins }) => [`${pins.pin}`],
    example: name => [`if (${name}.pressed()) Serial.println("Gedrückt");`] },
  analog: { name: "Analoger Sensor", group: "Eingabe", text: "Potentiometer, Lichtsensor, Bodenfeuchte und alles andere mit einem Analogausgang.", signals: [{ key: "pin", label: "Signal", need: "analog" }],
    wiring: power3, note: "Am Pin dürfen höchstens 3,3 V anliegen.",
    struct: "AnalogSensor", code: [
      "struct AnalogSensor {",
      "  uint8_t pin;",
      "  explicit AnalogSensor(uint8_t pin) : pin(pin) {}",
      "  bool begin() { pinMode(pin, INPUT); return true; }",
      "  int raw() { return analogRead(pin); }",
      "#if defined(ARDUINO_ARCH_ESP32)",
      "  int percent() { return raw() * 100L / 4095; }",
      "#else",
      "  int percent() { return raw() * 100L / 1023; }",
      "#endif",
      "};"], arguments: ({ pins }) => [`${pins.pin}`],
    example: name => [`Serial.println(${name}.percent());`, "delay(200);"] },
  motion: { name: "Bewegungsmelder (PIR)", group: "Sensoren", text: "Erkennt Menschen und Tiere, zum Beispiel HC-SR501.", signals: [{ key: "pin", label: "OUT", need: "input" }],
    wiring: ["VCC an 5 V", "GND an GND"], note: "Nach dem Einschalten braucht der Sensor etwa eine Minute, bis er zuverlässig ist.",
    struct: "MotionSensor", code: [
      "struct MotionSensor {",
      "  uint8_t pin;",
      "  explicit MotionSensor(uint8_t pin) : pin(pin) {}",
      "  bool begin() { pinMode(pin, INPUT); return true; }",
      "  bool motion() { return digitalRead(pin) == HIGH; }",
      "};"], arguments: ({ pins }) => [`${pins.pin}`],
    example: name => [`if (${name}.motion()) Serial.println("Bewegung");`, "delay(200);"] },
  dht: { name: "DHT22 / DHT11", group: "Sensoren", text: "Temperatur und Luftfeuchte.", signals: [{ key: "pin", label: "DATA", need: "pullup" }],
    options: [{ key: "dht11", label: "DHT11 (blaues Gehäuse)", value: false }],
    libraries: ["DHT sensor library", "Adafruit Unified Sensor"], includes: ["<DHT.h>"],
    wiring: power3, note: "Ohne Platine gehört ein Widerstand von 10 kΩ zwischen DATA und 3,3 V. Lies höchstens alle 2 Sekunden.",
    struct: "Climate", code: [
      "struct Climate {",
      "  DHT sensor;",
      "  Climate(uint8_t pin, uint8_t type) : sensor(pin, type) {}",
      "  bool begin() { sensor.begin(); return true; }",
      "  // NAN, wenn der Sensor nicht antwortet",
      "  float temperature() { return sensor.readTemperature(); }",
      "  float humidity() { return sensor.readHumidity(); }",
      "};"], arguments: ({ pins, options }) => [`${pins.pin}`, options.dht11 ? "DHT11" : "DHT22"],
    example: name => [`Serial.println(${name}.temperature());`, `Serial.println(${name}.humidity());`, "delay(2000);"] },
  ds18b20: { name: "DS18B20", group: "Sensoren", text: "Temperatur, auch wasserdicht mit Kabel.", signals: [{ key: "pin", label: "DATA", need: "pullup" }],
    libraries: ["OneWire", "DallasTemperature"], includes: ["<OneWire.h>", "<DallasTemperature.h>"],
    wiring: [...power3, "4,7 kΩ zwischen DATA und 3,3 V"],
    struct: "Thermometer", code: [
      "struct Thermometer {",
      "  OneWire wire; DallasTemperature sensors;",
      "  explicit Thermometer(uint8_t pin) : wire(pin), sensors(&wire) {}",
      "  bool begin() { sensors.begin(); return true; }",
      "  // -127, wenn kein Sensor antwortet",
      "  float temperature() { sensors.requestTemperatures(); return sensors.getTempCByIndex(0); }",
      "};"], arguments: ({ pins }) => [`${pins.pin}`],
    example: name => [`Serial.println(${name}.temperature());`, "delay(1000);"] },
  bme280: { name: "BME280", group: "Sensoren", text: "Temperatur, Luftfeuchte und Luftdruck.", signals: i2c,
    libraries: ["Adafruit BME280 Library", "Adafruit Unified Sensor", "Adafruit BusIO"], includes: ["<Wire.h>", "<Adafruit_BME280.h>"],
    wiring: power3,
    struct: "Weather", code: [
      "struct Weather {",
      "  Adafruit_BME280 sensor;",
      "  bool begin() { return sensor.begin(0x76) || sensor.begin(0x77); }",
      "  float temperature() { return sensor.readTemperature(); }",
      "  float humidity() { return sensor.readHumidity(); }",
      "  // Luftdruck in hPa",
      "  float pressure() { return sensor.readPressure() / 100.0f; }",
      "};"], arguments: () => [],
    example: name => [`Serial.println(${name}.temperature());`, `Serial.println(${name}.pressure());`, "delay(2000);"] },
  ultrasonic: { name: "Abstandssensor HC-SR04", group: "Sensoren", text: "Misst 2 bis 400 cm mit Ultraschall.",
    signals: [{ key: "trigger", label: "TRIG", need: "output" }, { key: "echo", label: "ECHO", need: "input" }],
    wiring: ["VCC an 5 V", "GND an GND"], note: "ECHO liefert 5 V. Am ESP32 gehört ein Spannungsteiler dazwischen: 1 kΩ zum Pin, 2 kΩ vom Pin nach GND.",
    struct: "Distance", code: [
      "struct Distance {",
      "  uint8_t trigger, echo;",
      "  Distance(uint8_t trigger, uint8_t echo) : trigger(trigger), echo(echo) {}",
      "  bool begin() { pinMode(trigger, OUTPUT); digitalWrite(trigger, LOW); pinMode(echo, INPUT); return true; }",
      "  // NAN, wenn nichts in Reichweite ist",
      "  float centimeters() {",
      "    digitalWrite(trigger, HIGH);",
      "    delayMicroseconds(10);",
      "    digitalWrite(trigger, LOW);",
      "    const unsigned long time = pulseIn(echo, HIGH, 30000);",
      "    return time ? time / 58.0f : NAN;",
      "  }",
      "};"], arguments: ({ pins }) => [`${pins.trigger}`, `${pins.echo}`],
    example: name => [`Serial.println(${name}.centimeters());`, "delay(200);"] },
  oled: { name: "OLED 128×64 (SSD1306)", group: "Anzeigen", text: "Kleines Display mit Text und Grafik.", signals: i2c,
    libraries: ["Adafruit SSD1306", "Adafruit GFX Library", "Adafruit BusIO"], includes: ["<Wire.h>", "<Adafruit_SSD1306.h>"],
    wiring: power3,
    struct: "Oled", code: [
      "struct Oled {",
      "  Adafruit_SSD1306 display{128, 64, &Wire, -1};",
      "  bool begin() {",
      "    if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) return false;",
      "    display.setTextColor(SSD1306_WHITE);",
      "    display.clearDisplay();",
      "    display.display();",
      "    return true;",
      "  }",
      "  // Zeigt den Text, Zeilen mit \\n getrennt",
      "  void show(const String &text, uint8_t size = 1) {",
      "    display.clearDisplay();",
      "    display.setTextSize(size);",
      "    display.setCursor(0, 0);",
      "    display.print(text);",
      "    display.display();",
      "  }",
      "};"], arguments: () => [],
    example: name => [`${name}.show("Hallo", 2);`, "delay(1000);"] },
  lcd: { name: "LCD 16×2 mit I2C", group: "Anzeigen", text: "Textanzeige mit zwei Zeilen.", signals: i2c,
    options: [{ key: "address", label: "I2C-Adresse (39 = 0x27, 63 = 0x3F)", value: 39, min: 8, max: 119 }],
    libraries: ["LiquidCrystal I2C"], includes: ["<Wire.h>", "<LiquidCrystal_I2C.h>"],
    wiring: ["VCC an 5 V", "GND an GND"], note: "Das Modul zieht SDA und SCL meist auf 5 V. Am ESP32 gehört ein Pegelwandler dazwischen.",
    struct: "Lcd", code: [
      "struct Lcd {",
      "  LiquidCrystal_I2C lcd;",
      "  explicit Lcd(uint8_t address) : lcd(address, 16, 2) {}",
      "  bool begin() { lcd.init(); lcd.backlight(); return true; }",
      "  // Zeile 0 oder 1",
      "  void show(uint8_t line, const String &text) {",
      "    String padded = text.substring(0, 16);",
      "    while (padded.length() < 16) padded += ' ';",
      "    lcd.setCursor(0, line);",
      "    lcd.print(padded);",
      "  }",
      "};"], arguments: ({ options }) => [`${options.address}`],
    example: name => [`${name}.show(0, "Hallo");`, "delay(1000);"] },
};

/** Starting point for a newly added part. */
export function newPart(type: string, name: string): PartEntry {
  return { type, name, pins: {}, options: Object.fromEntries((partTypes[type].options ?? []).map(option => [option.key, option.value])) };
}

/** Reads the parts of a project file; unknown types are kept out of everything. */
export function readParts(value: unknown): PartEntry[] {
  return (Array.isArray(value) ? value : []).filter((entry): entry is PartEntry => Object.hasOwn(partTypes, entry?.type ?? "") && typeof entry.name === "string")
    .map(entry => ({ ...newPart(entry.type, entry.name), pins: entry.pins ?? {}, options: { ...newPart(entry.type, "").options, ...entry.options } }));
}

const shared = (need: Need) => need === "sda" || need === "scl";

/** Can this pin do it? Nothing is known about boards without pin data. */
export function pinFits(board: string, pin: number, need: Need): boolean {
  const layout = layoutFor(board);
  if (!layout) return true;
  if (!layout.editable.includes(pin)) return false;
  if (need === "analog") return pinSupports(layout, pin, "analog");
  if (need === "pwm" && !pinSupports(layout, pin, "pwm")) return false;
  return need === "input" ? pinSupports(layout, pin, "digital") : pinSupports(layout, pin, "digital") && !layout.inputOnly.includes(pin);
}

/** Pins other things of the sketch already use; the two I2C wires may be shared. */
export function takenPins(generator: Pick<Generator, "interfaces">, parts: PartEntry[], pins: Pins, own: number, need: Need): Set<number> {
  const taken = new Set(Object.keys(pins).map(Number));
  for (const entry of generator.interfaces) for (const [signal, pin] of Object.entries(entry.pins)) if (!(shared(need) && entry.kind === "i2c" && signal === need)) taken.add(pin);
  parts.forEach((part, index) => {
    if (index === own) return;
    for (const signal of partTypes[part.type].signals) if (!(shared(need) && signal.need === need)) taken.add(part.pins[signal.key]);
  });
  return taken;
}

const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,23}$/;

export function checkParts(generator: Pick<Generator, "interfaces" | "tasks" | "resources">, parts: PartEntry[], pins: Pins, board: string, fqbn: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  const layout = layoutFor(board);
  const names = new Set([...generator.interfaces, ...generator.tasks, ...generator.resources].map(entry => entry.name));
  let bus: Record<string, number> | undefined;
  parts.forEach((part, index) => {
    const type = partTypes[part.type];
    const what = `${type.name} «${part.name || "ohne Namen"}»`;
    if (!identifier.test(part.name)) errors.push(`${what}: Nimm 1–24 Buchstaben, Zahlen oder _ als Namen.`);
    else if (names.has(part.name) || Object.values(partTypes).some(other => other.struct === part.name)) errors.push(`${what}: Diesen Namen gibt es schon.`);
    names.add(part.name);
    const own = new Set<number>();
    for (const signal of type.signals) {
      const pin = part.pins[signal.key];
      const place = `${what}, ${signal.label}`;
      if (!Number.isInteger(pin) || pin < 0 || pin > 99) { errors.push(`${place}: Wähle einen Pin.`); continue; }
      if (!pinFits(board, pin, signal.need)) errors.push(`${place}: GPIO ${pin} geht dafür auf diesem Board nicht.`);
      else if (own.has(pin) || takenPins(generator, parts, pins, index, signal.need).has(pin)) errors.push(`${place}: GPIO ${pin} ist schon belegt.`);
      own.add(pin);
      if (layout && signal.need === "analog" && layout.adc2.includes(pin) && !layout.adc1.includes(pin)) warnings.push(`${place}: GPIO ${pin} misst nicht, solange WLAN läuft.`);
      if (layout?.notes[pin]) warnings.push(`${place}: GPIO ${pin}. ${layout.notes[pin]}`);
      if (shared(signal.need)) {
        bus ??= {};
        if (bus[signal.need] !== undefined && bus[signal.need] !== pin) errors.push(`${place}: Alle I2C-Bauteile brauchen dieselben Pins.`);
        bus[signal.need] ??= pin;
      }
    }
    for (const option of type.options ?? []) {
      const value = part.options[option.key];
      if (typeof option.value === "number" && (!Number.isInteger(value) || Number(value) < (option.min ?? 0) || Number(value) > (option.max ?? 65535))) errors.push(`${what}, ${option.label}: ${option.min} bis ${option.max}.`);
    }
  });
  if (parts.length && fqbn && !hasTasks(fqbn) && !fqbn.startsWith("arduino:avr:")) warnings.push("Die Bauteile sind nur für ESP32 und Arduino AVR geprüft.");
  return { errors, warnings };
}

/** Content of `core_studio_parts.h`; empty without parts. Check for errors first. */
export function partsCode(parts: PartEntry[], fqbn: string, mark: string): string {
  if (!parts.length) return "";
  const used = [...new Set(parts.map(part => part.type))].map(type => partTypes[type]);
  const bus = parts.find(part => partTypes[part.type].signals === i2c)?.pins;
  const structs = [...new Map(used.map(type => [type.struct, type.code])).values()];
  return [mark, "#pragma once", "#include <Arduino.h>", ...[...new Set(used.flatMap(type => type.includes ?? []))].map(include => `#include ${include}`), "",
    ...structs.flatMap(code => [...code, ""]),
    ...parts.map(part => { const values = partTypes[part.type].arguments(part).join(", "); return `${hasTasks(fqbn) ? "inline" : "static"} ${partTypes[part.type].struct} ${part.name}${values ? `(${values})` : ""};`; }), "",
    "namespace core_studio_parts {",
    "// Startet alle Bauteile. OpenMCI ruft das am Anfang von setup() auf. Falsch heisst: Eines antwortet nicht.",
    "inline bool begin() {",
    "  bool ok = true;",
    ...bus ? [hasTasks(fqbn) ? `  Wire.begin(${bus.sda}, ${bus.scl});` : "  Wire.begin();"] : [],
    ...parts.map(part => `  ok = ${part.name}.begin() && ok;`),
    "  return ok;", "}", "}", ""].join("\n");
}

/** Libraries all these parts need. */
export const partLibraries = (parts: PartEntry[]) => [...new Set(parts.flatMap(part => partTypes[part.type].libraries ?? []))];
