// Nur beim bestätigten Waveshare ESP32-S3-DEV-KIT-N8R8 aktivieren:
// #define ONBOARD_RGB_PIN 38

void setup() {
  Serial.begin(115200);
}

void loop() {
  Serial.println("Blink");
#ifdef ONBOARD_RGB_PIN
  rgbLedWrite(ONBOARD_RGB_PIN, 0, 16, 0);
#endif
  delay(500);
#ifdef ONBOARD_RGB_PIN
  rgbLedWrite(ONBOARD_RGB_PIN, 0, 0, 0);
#endif
  delay(500);
}
