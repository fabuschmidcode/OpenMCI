// OpenMCI – Open Microcontroller IDE
// Copyright (C) 2026 Fabian Schmid
// SPDX-License-Identifier: GPL-3.0-or-later

// Added by OpenMCI only when a program runs in the simulator, never to a program for a real
// board. The simulator has no pins, so the pin functions report to OpenMCI instead and read
// the values that were set there. They talk over UART 1, one line per change:
//   to OpenMCI    <pin> <kind> <value>    kinds: O output, W PWM, C DAC, I/U/L input, A analog
//   from OpenMCI  <pin> <value>
#include <Arduino.h>
#include <hal/uart_ll.h>

namespace {
constexpr int PIN_COUNT = 64;

struct Handler {
  voidFuncPtrArg call;
  void *arg;
  int mode;
};

volatile char kinds[PIN_COUNT];
volatile uint16_t values[PIN_COUNT];
Handler handlers[PIN_COUNT];

// The driver with its interrupts makes the simulated ESP32-C3 crash, so the task asks the UART itself.
uart_dev_t *const uart = UART_LL_GET_HW(1);

bool receive(char &next) {
#if CONFIG_IDF_TARGET_ESP32
  // uart_ll_get_rxfifo_len asks for something here that the simulator does not know.
  if (!uart->status.rxfifo_cnt) return false;
#else
  if (!uart_ll_get_rxfifo_len(uart)) return false;
#endif
  uart_ll_read_rxfifo(uart, reinterpret_cast<uint8_t *>(&next), 1);
  return true;
}

void send(const char *text) {
  for (; *text; text++) {
    while (!uart_ll_get_txfifo_len(uart)) vTaskDelay(1);
    uart_ll_write_txfifo(uart, reinterpret_cast<const uint8_t *>(text), 1);
  }
}

void setInput(int pin, uint16_t value) {
  const bool before = values[pin], now = value;
  values[pin] = value;
  const Handler handler = handlers[pin];
  if (handler.call && before != now && (handler.mode == CHANGE || handler.mode == (now ? RISING : FALLING))) {
    handler.call(handler.arg);
  }
}

void link(void *) {
  static char sentKinds[PIN_COUNT];
  static uint16_t sentValues[PIN_COUNT];
  char text[24];
  size_t length = 0;
  for (;;) {
    char next;
    while (receive(next)) {
      if (next != '\n') {
        if (length < sizeof(text) - 1) text[length++] = next;
        continue;
      }
      text[length] = 0;
      length = 0;
      unsigned pin, value;
      if (sscanf(text, "%u %u", &pin, &value) == 2 && pin < PIN_COUNT) setInput(pin, value);
    }
    for (int pin = 0; pin < PIN_COUNT; pin++) {
      const char kind = kinds[pin];
      const uint16_t value = values[pin];
      if (!kind || (kind == sentKinds[pin] && value == sentValues[pin])) continue;
      sentKinds[pin] = kind;
      sentValues[pin] = value;
      char line[24];
      snprintf(line, sizeof(line), "%d %c %u\n", pin, kind, value);
      send(line);
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

void begin() {
  static bool started = false;
  if (started || xPortInIsrContext()) return;
  started = true;
  xTaskCreate(link, "simulator", 4096, nullptr, 1, nullptr);
}

void show(uint8_t pin, char kind, uint16_t value) {
  if (pin >= PIN_COUNT) return;
  kinds[pin] = kind;
  values[pin] = value;
  begin();
}

uint16_t input(uint8_t pin, char kind) {
  if (pin >= PIN_COUNT) return 0;
  if (!kinds[pin]) kinds[pin] = kind;
  begin();
  return values[pin];
}
}  // namespace

extern "C" {
void pinMode(uint8_t pin, uint8_t mode) {
  if (pin >= PIN_COUNT) return;
  const char kind = mode == INPUT_PULLUP ? 'U' : mode == INPUT_PULLDOWN ? 'L' : mode == INPUT ? 'I' : mode == ANALOG ? 'A' : 'O';
  // Setting the same mode again must not undo what was set in OpenMCI.
  if (kinds[pin] != kind) show(pin, kind, kind == 'U' ? 1 : kind == 'O' ? values[pin] : 0);
}
void digitalWrite(uint8_t pin, uint8_t value) { show(pin, 'O', value ? 1 : 0); }
int digitalRead(uint8_t pin) { return input(pin, 'I') ? HIGH : LOW; }
uint16_t analogRead(uint8_t pin) {
  if (pin < PIN_COUNT && kinds[pin] != 'A') show(pin, 'A', 0);
  return input(pin, 'A');
}
int32_t analogReadMilliVolts(uint8_t pin) { return analogRead(pin) * 3300 / 4095; }
#if SOC_DAC_SUPPORTED
bool dacWrite(uint8_t pin, uint8_t value) {
  show(pin, 'C', value);
  return true;
}
#endif
void attachInterruptArg(uint8_t pin, voidFuncPtrArg handler, void *arg, int mode) {
  if (pin < PIN_COUNT) handlers[pin] = {handler, arg, mode};
  input(pin, 'I');
}
void attachInterrupt(uint8_t pin, voidFuncPtr handler, int mode) {
  attachInterruptArg(pin, reinterpret_cast<voidFuncPtrArg>(handler), nullptr, mode);
}
void detachInterrupt(uint8_t pin) {
  if (pin < PIN_COUNT) handlers[pin] = {};
}
// The linker sends calls of analogWrite and ledcWrite here.
void __wrap_analogWrite(uint8_t pin, int value) { show(pin, 'W', value); }
bool __wrap_ledcWrite(uint8_t pin, uint32_t duty) {
  show(pin, 'W', duty);
  return true;
}
}
