// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

#include <Arduino.h>
#include <cstdio>
#include <cstring>

/*BUS_FLAGS*/
#if CS_UART || CS_I2C || CS_SPI || CS_TWAI
#define CS_BUSES 1
#include <esp_log.h>
#endif
#if CS_I2C
#include <Wire.h>
#endif
#if CS_SPI
#include <SPI.h>
#endif
#if CS_TWAI
#include <esp_twai.h>
#include <esp_twai_onchip.h>
#endif

struct TestPin {
  uint8_t gpio;
  char kind;
  int value;
};

TestPin pins[] = {
/*PIN_LIST*/
};

// UART ('u'), I2C ('i'), SPI ('s') or CAN ('c') with its signals in the order of `name`.
struct TestBus {
  char kind;
  uint8_t unit;
  int8_t pins[4];
  uint32_t speed;
  const char *name;
  bool ready = false;
  volatile bool lost = false, framing = false;
  uint8_t data[28] = {}, length = 0;
  uint8_t probe = 0, found[16] = {};
  unsigned long last = 0;
};

constexpr unsigned long leaseMs = 1500;
bool armed = false;
unsigned long lastKeep = 0;
unsigned long lastReport = 0;

char command[112];
size_t commandLength = 0;
bool discardCommand = false;

// On startup, expiry or release, the test outputs are high impedance.
void releaseOutputs() {
  armed = false;
  for (auto &pin : pins) {
    if (pin.kind == 'D' || pin.kind == 'P' || pin.kind == 'A') {
      if (pin.kind == 'P' && pin.value >= 0) ledcDetach(pin.gpio);
#if SOC_DAC_SUPPORTED
      if (pin.kind == 'A' && pin.value >= 0) dacDisable(pin.gpio);
#endif
      pinMode(pin.gpio, INPUT);
      pin.value = -1;
    }
  }
}

void reportLine(const char *line) {
  const size_t length = strlen(line);
  if (Serial.availableForWrite() >= static_cast<int>(length)) {
    Serial.write(reinterpret_cast<const uint8_t *>(line), length);
  }
}

#if CS_BUSES
TestBus buses[] = {
/*BUS_LIST*/
};

// Bytes of an interface only move on when the line to the PC has room, and pin values keep some of it.
bool hasRoom() {
#if ARDUINO_USB_CDC_ON_BOOT && !ARDUINO_USB_MODE
  return Serial.availableForWrite() > 0;
#else
  return Serial.availableForWrite() >= 256;
#endif
}

size_t appendHex(char *line, size_t at, size_t size, const uint8_t *data, size_t length) {
  for (size_t index = 0; index < length && at + 4 < size; ++index) at += snprintf(line + at, size - at, "%02X", data[index]);
  line[at++] = '\n';
  line[at] = '\0';
  return at;
}

void reportReply(unsigned index, unsigned address, unsigned error, const uint8_t *data, size_t length) {
  char line[112];
  const size_t at = snprintf(line, sizeof(line), "CS_XFER,%u,%u,%u,", index, address, error);
  appendHex(line, at, sizeof(line), data, length);
  reportLine(line);
}

#if CS_UART
HardwareSerial *const uarts[] = {
  &Serial1,
#if CS_UART > 1
  &Serial2,
#endif
};

void beginUart(TestBus &bus) {
  HardwareSerial &uart = *uarts[bus.unit];
  uart.setRxBufferSize(4096);
  uart.begin(bus.speed, SERIAL_8N1, bus.pins[0], bus.pins[1]);
  bus.ready = static_cast<bool>(uart);
  uart.onReceiveError([&bus](hardwareSerial_error_t error) {
    if (error == UART_FRAME_ERROR || error == UART_PARITY_ERROR) bus.framing = true;
    if (error == UART_BUFFER_FULL_ERROR || error == UART_FIFO_OVF_ERROR) bus.lost = true;
  });
}

// Printable text stays as it is, everything else becomes %XX, so one report is one line.
void reportUart(TestBus &bus, unsigned index) {
  char line[112];
  size_t at = snprintf(line, sizeof(line), "CS_RX,%u,", index);
  for (uint8_t position = 0; position < bus.length; ++position) {
    const uint8_t byte = bus.data[position];
    if (byte >= 32 && byte < 127 && byte != '%') line[at++] = static_cast<char>(byte);
    else at += snprintf(line + at, sizeof(line) - at, "%%%02X", byte);
  }
  line[at++] = '\n';
  Serial.write(reinterpret_cast<const uint8_t *>(line), at);
  bus.length = 0;
}

void serviceUart(TestBus &bus, unsigned index) {
  HardwareSerial &uart = *uarts[bus.unit];
  for (int count = 0; count < 256 && hasRoom() && uart.available(); ++count) {
    bus.data[bus.length++] = static_cast<uint8_t>(uart.read());
    bus.last = millis();
    if (bus.length == sizeof(bus.data)) reportUart(bus, index);
  }
  if (bus.length && millis() - bus.last >= 20 && hasRoom()) reportUart(bus, index);
}
#endif

#if CS_I2C
TwoWire *const wires[] = {
  &Wire,
#if CS_I2C > 1
  &Wire1,
#endif
};

constexpr uint8_t firstAddress = 0x08, lastAddress = 0x77;

void beginI2c(TestBus &bus) {
  TwoWire &wire = *wires[bus.unit];
  bus.ready = wire.begin(bus.pins[0], bus.pins[1], bus.speed);
  wire.setTimeOut(20);
}

// One address per call, so a search never holds up the outputs. A bus that does not answer at all ends it.
void serviceI2c(TestBus &bus, unsigned index) {
  if (!bus.probe) {
    if (bus.last && millis() - bus.last < 3000) return;
    bus.probe = firstAddress;
    memset(bus.found, 0, sizeof(bus.found));
  }
  TwoWire &wire = *wires[bus.unit];
  wire.beginTransmission(bus.probe);
  const uint8_t error = wire.endTransmission();
  if (error == 0) bus.found[bus.probe / 8] |= 1 << (bus.probe % 8);
  const bool broken = error != 0 && error != 2;
  if (!broken && bus.probe++ < lastAddress) return;
  char line[384];
  size_t at = snprintf(line, sizeof(line), "CS_I2C,%u,%s", index, broken ? "!" : "");
  bool first = true;
  for (uint8_t address = firstAddress; !broken && address <= lastAddress; ++address) {
    if (!(bus.found[address / 8] & 1 << (address % 8))) continue;
    at += snprintf(line + at, sizeof(line) - at, first ? "%02X" : ".%02X", address);
    first = false;
  }
  snprintf(line + at, sizeof(line) - at, "\n");
  reportLine(line);
  bus.probe = 0;
  bus.last = millis() | 1;
}

void transferI2c(TestBus &bus, unsigned index, unsigned address, unsigned count, const uint8_t *data, size_t length) {
  TwoWire &wire = *wires[bus.unit];
  uint8_t error = 0, reply[32];
  size_t received = 0;
  if (length) {
    wire.beginTransmission(static_cast<uint8_t>(address));
    wire.write(data, length);
    error = wire.endTransmission(count == 0);
  }
  if (!error && count) {
    wire.requestFrom(static_cast<uint8_t>(address), static_cast<uint8_t>(count));
    while (received < sizeof(reply) && wire.available()) reply[received++] = static_cast<uint8_t>(wire.read());
    if (!received) error = 2;
  }
  reportReply(index, address, error, reply, received);
}
#endif

#if CS_SPI
#if CS_SPI > 1
SPIClass secondSpi(HSPI);
#endif
SPIClass *const spis[] = {
  &SPI,
#if CS_SPI > 1
  &secondSpi,
#endif
};

void beginSpi(TestBus &bus) {
  pinMode(bus.pins[3], OUTPUT);
  digitalWrite(bus.pins[3], HIGH);
  bus.ready = spis[bus.unit]->begin(bus.pins[0], bus.pins[1], bus.pins[2], -1);
}

void transferSpi(TestBus &bus, unsigned index, unsigned mode, const uint8_t *data, size_t length) {
  static const uint8_t modes[] = {SPI_MODE0, SPI_MODE1, SPI_MODE2, SPI_MODE3};
  SPIClass &spi = *spis[bus.unit];
  uint8_t reply[32];
  spi.beginTransaction(SPISettings(bus.speed, MSBFIRST, modes[mode & 3]));
  digitalWrite(bus.pins[3], LOW);
  for (size_t position = 0; position < length; ++position) reply[position] = spi.transfer(data[position]);
  digitalWrite(bus.pins[3], HIGH);
  spi.endTransaction();
  reportReply(index, mode & 3, 0, reply, length);
}
#endif

#if CS_TWAI
struct CanFrame {
  uint32_t id;
  bool extended;
  uint8_t length;
  uint8_t data[8];
};

twai_node_handle_t canNode = nullptr;
QueueHandle_t canQueue = nullptr;

bool ARDUINO_ISR_ATTR canReceived(twai_node_handle_t node, const twai_rx_done_event_data_t *, void *) {
  CanFrame message = {};
  twai_frame_t frame = {};
  frame.buffer = message.data;
  frame.buffer_len = sizeof(message.data);
  BaseType_t woken = pdFALSE;
  if (twai_node_receive_from_isr(node, &frame) == ESP_OK) {
    message.id = frame.header.id;
    message.extended = frame.header.ide;
    message.length = frame.header.dlc > 8 ? 8 : frame.header.dlc;
    xQueueSendFromISR(canQueue, &message, &woken);
  }
  return woken == pdTRUE;
}

void beginCan(TestBus &bus) {
  canQueue = xQueueCreate(32, sizeof(CanFrame));
  twai_onchip_node_config_t config = {};
  config.io_cfg.rx = static_cast<gpio_num_t>(bus.pins[0]);
  config.io_cfg.tx = static_cast<gpio_num_t>(bus.pins[1]);
  config.io_cfg.quanta_clk_out = GPIO_NUM_NC;
  config.io_cfg.bus_off_indicator = GPIO_NUM_NC;
  config.bit_timing.bitrate = bus.speed;
  config.fail_retry_cnt = 3;
  config.tx_queue_depth = 1;
  twai_event_callbacks_t callbacks = {};
  callbacks.on_rx_done = canReceived;
  bus.ready = canQueue && twai_new_node_onchip(&config, &canNode) == ESP_OK
    && twai_node_register_event_callbacks(canNode, &callbacks, nullptr) == ESP_OK && twai_node_enable(canNode) == ESP_OK;
}

void serviceCan(unsigned index) {
  CanFrame message;
  for (int count = 0; count < 8 && hasRoom() && xQueueReceive(canQueue, &message, 0) == pdTRUE; ++count) {
    char line[48];
    const size_t at = snprintf(line, sizeof(line), message.extended ? "CS_CAN,%u,%08lXx," : "CS_CAN,%u,%03lX,", index, static_cast<unsigned long>(message.id));
    appendHex(line, at, sizeof(line), message.data, message.length);
    reportLine(line);
  }
}
#endif

// "<interface>,<address or SPI mode>,<bytes to read>,<bytes to write as hex>"
void transferBus(const char *text) {
  unsigned int index, address, count, value;
  int start = 0;
  if (sscanf(text, "%1u,%3u,%2u,%n", &index, &address, &count, &start) != 3 || !start) return;
  if (index >= sizeof(buses) / sizeof(buses[0]) || address > 127 || count > 32) return;
  uint8_t data[32];
  size_t length = 0;
  for (const char *byte = text + start; *byte; byte += 2) {
    if (length >= sizeof(data) || !isxdigit(byte[0]) || !isxdigit(byte[1]) || sscanf(byte, "%2x", &value) != 1) return;
    data[length++] = static_cast<uint8_t>(value);
  }
  TestBus &bus = buses[index];
  if (!bus.ready) return;
  switch (bus.kind) {
#if CS_UART
    case 'u':
      if (bus.pins[1] >= 0) uarts[bus.unit]->write(data, length);
      break;
#endif
#if CS_I2C
    case 'i': transferI2c(bus, index, address, count, data, length); break;
#endif
#if CS_SPI
    case 's': transferSpi(bus, index, address, data, length); break;
#endif
  }
}

void beginBuses() {
  esp_log_level_set("*", ESP_LOG_NONE);
  for (auto &bus : buses) {
    switch (bus.kind) {
#if CS_UART
      case 'u': beginUart(bus); break;
#endif
#if CS_I2C
      case 'i': beginI2c(bus); break;
#endif
#if CS_SPI
      case 's': beginSpi(bus); break;
#endif
#if CS_TWAI
      case 'c': beginCan(bus); break;
#endif
    }
  }
}

void serviceBuses(unsigned long now) {
  static unsigned long lastStates = 0;
  const bool states = now - lastStates >= 1000;
  if (states) lastStates = now;
  unsigned index = 0;
  for (auto &bus : buses) {
    if (states) {
      char line[80];
      snprintf(line, sizeof(line), "CS_BUS,%u,%s,%s\n", index, bus.name, !bus.ready ? "fail" : bus.lost ? "lost" : bus.framing ? "frame" : "ok");
      bus.lost = bus.framing = false;
      reportLine(line);
    }
    if (bus.ready) {
      switch (bus.kind) {
#if CS_UART
        case 'u': serviceUart(bus, index); break;
#endif
#if CS_I2C
        case 'i': serviceI2c(bus, index); break;
#endif
#if CS_TWAI
        case 'c': serviceCan(index); break;
#endif
      }
    }
    ++index;
  }
}
#endif

void applyCommand(const char *line) {
#if CS_BUSES
  if (strncmp(line, "CS_DO,", 6) == 0) {
    transferBus(line + 6);
    return;
  }
#endif
  if (strcmp(line, "CS_ARM") == 0) {
    armed = true;
    lastKeep = millis();
    return;
  }
  if (strcmp(line, "CS_RELEASE") == 0) {
    releaseOutputs();
    return;
  }
  if (!armed) return;
  if (strcmp(line, "CS_KEEP") == 0) {
    lastKeep = millis();
    return;
  }
  unsigned int gpio, value;
  char extra;
  if (sscanf(line, "CS_SET,%2u,%4u%c", &gpio, &value, &extra) != 2 || value > 4095) return;
  for (auto &pin : pins) {
    if (pin.gpio != gpio) continue;
    if (pin.kind == 'D' && value <= 1) {
      if (pin.value < 0) pinMode(pin.gpio, OUTPUT);
      digitalWrite(pin.gpio, value ? HIGH : LOW);
      pin.value = value;
    } else if (pin.kind == 'A' && value <= 255) {
#if SOC_DAC_SUPPORTED
      dacWrite(pin.gpio, value);
      pin.value = value;
#endif
    } else if (pin.kind == 'P') {
      if (pin.value < 0 && !ledcAttach(pin.gpio, 5000, 12)) return;
      if (ledcWrite(pin.gpio, value)) {
        pin.value = value;
      } else {
        ledcDetach(pin.gpio);
        pinMode(pin.gpio, INPUT);
        pin.value = -1;
      }
    }
    return;
  }
}

void setup() {
  // Without this the UART of a USB converter takes 128 bytes at a time, too few for all pins at once.
#if !ARDUINO_USB_CDC_ON_BOOT || ARDUINO_USB_MODE
  Serial.setTxBufferSize(1024);
#endif
  Serial.begin(115200);
  analogReadResolution(12);
  releaseOutputs();
  for (const auto &pin : pins) {
    if (pin.kind == 'd' || pin.kind == 'a') pinMode(pin.gpio, INPUT);
    if (pin.kind == 'u') pinMode(pin.gpio, INPUT_PULLUP);
  }
#if CS_BUSES
  beginBuses();
#endif
}

void loop() {
  const unsigned long now = millis();
  if (armed && now - lastKeep >= leaseMs) releaseOutputs();

  // Bound work per loop so a busy serial line cannot starve the watchdog.
  for (int count = 0; count < 128 && Serial.available(); ++count) {
    const int byte = Serial.read();
    if (byte == '\n') {
      if (!discardCommand) {
        command[commandLength] = '\0';
        applyCommand(command);
      }
      commandLength = 0;
      discardCommand = false;
    } else if (byte == '\r') {
      continue;
    } else if (byte < 32 || byte > 126 || commandLength >= sizeof(command) - 1) {
      discardCommand = true;
    } else if (!discardCommand) {
      command[commandLength++] = static_cast<char>(byte);
    }
  }

  if (now - lastReport >= 150) {
    lastReport = now;
    reportLine(armed ? "CS_ARMED,1\n" : "CS_ARMED,0\n");
    for (const auto &pin : pins) {
      char line[48];
      const bool output = pin.kind == 'D' || pin.kind == 'P' || pin.kind == 'A';
      long value = output ? pin.value : pin.kind == 'a' ? analogRead(pin.gpio) : digitalRead(pin.gpio);
#if SOC_TOUCH_SENSOR_SUPPORTED
      if (pin.kind == 't') value = static_cast<long>(touchRead(pin.gpio));
#endif
      snprintf(line, sizeof(line), "%s,%u,%c,%ld\n", output ? "CS_OUT" : "CS_PIN",
               static_cast<unsigned>(pin.gpio), pin.kind, value);
      reportLine(line);
    }
  }
#if CS_BUSES
  serviceBuses(now);
#endif
  delay(2);
}
