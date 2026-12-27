// The CyberPi's 128 x 128 display, an ST7789 on SPI. Its data/command, reset and backlight
// lines hang on the LEDs' chip, so every call runs in the board loop. Pins, window offset and
// orientation follow OpenMBot's docs/status-display.md (MIT).
#pragma once
#include <Adafruit_GFX.h>
#include <SPI.h>

#include "platform.h"

namespace robos {

constexpr uint8_t LCD_DC = 1 << 4, LCD_RESET = 1 << 5, LCD_LIGHT = 1 << 7;
constexpr int LCD_CS = 12, LCD_X = 3, LCD_Y = 2, LCD_SIZE = 128;

class Screen {
public:
  // pins(set, clear) changes the display's lines on the LEDs' chip.
  using Pins = void (*)(uint8_t set, uint8_t clear);
  void begin(Pins lines) {
    pins = lines;
    pinMode(LCD_CS, OUTPUT);
    digitalWrite(LCD_CS, HIGH);
    // MISO goes to an unused pin: the default one carries the board's I2C bus.
    spi.begin(4, 26, 2, -1);
    pins(LCD_RESET, LCD_LIGHT), delay(20);
    pins(0, LCD_RESET), delay(20);
    pins(LCD_RESET, 0), delay(150);
    send(0x01), delay(150);
    send(0x11), delay(120);
    send(0x3a, {0x05});
    send(0x36, {0xa8});
    send(0x20);
    clear();
    push();
    send(0x29), delay(20);
  }
  // Without backlight and with the controller asleep. The next show() wakes it.
  void sleep() {
    light(false);
    if (asleep) return;
    asleep = true;
    send(0x28), send(0x10);
  }
  // A title bar, whose colour shows the state, and up to eight lines.
  void show(const std::string &title, uint16_t colour, const std::vector<std::string> &lines, bool large) {
    if (asleep) send(0x11), delay(120), send(0x29), asleep = false;
    clear();
    canvas.fillRect(0, 0, LCD_SIZE, 20, colour);
    canvas.setTextWrap(false);
    canvas.setTextSize(1);
    canvas.setTextColor(0xffff);
    canvas.setCursor(6, 6);
    canvas.print(title.c_str());
    canvas.setTextWrap(true);
    int y = 28;
    for (auto &line : lines) {
      // Large letters where the line fits, 10 to a row.
      int size = large && line.size() <= 10 ? 2 : 1;
      canvas.setTextSize(size);
      canvas.setCursor(4, y);
      canvas.print(line.c_str());
      y = canvas.getCursorY() + 8 * size + 4;
    }
    push();
    light(true);
  }
  void light(bool on) {
    if (on != lit) pins(on ? LCD_LIGHT : 0, on ? 0 : LCD_LIGHT);
    lit = on;
  }

private:
  Pins pins = nullptr;
  SPIClass spi{HSPI};
  GFXcanvas16 canvas{LCD_SIZE, LCD_SIZE};
  bool lit = false, asleep = false;

  void clear() { canvas.fillScreen(0); }
  void select(bool on) {
    if (on) spi.beginTransaction(SPISettings(20000000, MSBFIRST, SPI_MODE0));
    digitalWrite(LCD_CS, on ? LOW : HIGH);
    if (!on) spi.endTransaction();
  }
  void send(uint8_t command, std::initializer_list<uint8_t> data = {}) {
    pins(0, LCD_DC);
    select(true), spi.write(command), select(false);
    if (!data.size()) return;
    pins(LCD_DC, 0);
    select(true), spi.writeBytes(data.begin(), data.size()), select(false);
  }
  void push() {
    if (!canvas.getBuffer()) return;
    send(0x2a, {0, LCD_X, 0, LCD_X + LCD_SIZE - 1});
    send(0x2b, {0, LCD_Y, 0, LCD_Y + LCD_SIZE - 1});
    send(0x2c);
    pins(LCD_DC, 0);
    select(true), spi.writePixels(canvas.getBuffer(), LCD_SIZE * LCD_SIZE * 2), select(false);
  }
};

} // namespace robos
