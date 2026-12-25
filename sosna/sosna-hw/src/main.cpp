#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <ESPAsyncWebServer.h>
#include <ESP8266HTTPClient.h>
#include <NeoPixelBus.h>
#include <math.h> // Для fabs

// ================= КОНФИГУРАЦИЯ =================
#define WIFI_SSID "TP-Link_49CB"        // ЗАМЕНИТЕ на вашу сеть
#define WIFI_PASS "sukaher271"          // ЗАМЕНИТЕ на ваш пароль
#define ORANGE_PI_IP "192.168.0.150"    // IP вашего Orange Pi

#define LED_PIN 5  // D1 на WeMos (через преобразователь уровней)
#define NUM_LEDS 200
#define MAGIC_NUMBER 0x4C454431         // "LED1"

// Увеличиваем лимит кадров до 3000. 
// Размер буфера: 12 (header) + 2400 (led table) + 21000 (frames) = 23 412 байт (~23 КБ)
// Это безопасно для ESP8266 (остается ~15-20 КБ свободной RAM для Wi-Fi и стека)
#define MAX_FRAMES 3000 
#define BUFFER_SIZE (12 + (NUM_LEDS * 12) + (MAX_FRAMES * 7)) 

// ================= БИНАРНЫЙ ПРОТОКОЛ =================
#pragma pack(push, 1)
struct PresetHeader {
    uint32_t magic;
    uint32_t preset_id;
    // loop_duration_ms удален отсюда
    uint16_t led_count;
    uint16_t total_frames;
}; // Теперь 12 байт (было 16)

struct LedInfo {
    uint16_t start_index;
    uint16_t frame_count;
    uint32_t loop_duration_ms;
    uint32_t phase_ms; // Сначала относительная, при загрузке станет абсолютной
}; // 2 + 2 + 4 + 4 = 12 байт

struct Frame {
    uint32_t t;
    uint8_t r;
    uint8_t g;
    uint8_t b;
};
#pragma pack(pop)

// Обновляем размер буфера под новые структуры: 12 (header) + (200 * 12) (led table) + (1500 * 7) (frames) = 12912 байт
#define BUFFER_SIZE (12 + (NUM_LEDS * 12) + (MAX_FRAMES * 7)) 

// ================= ПАМЯТЬ И СОСТОЯНИЕ =================
uint8_t presetBuffer[BUFFER_SIZE];
volatile bool hasPreset = false;
uint32_t currentPresetId = 0;
uint32_t startTime = 0;

// ================= NEOPIXELBUS И ГАММА =================
// ИСПРАВЛЕНО: BitBang метод для работы на любом пине (включая D2/GPIO4)
NeoPixelBus<NeoGrbFeature, NeoEsp8266BitBang800KbpsMethod> strip(NUM_LEDS, LED_PIN);

uint8_t gammaTable[256];
void buildGammaTable() {
    for (int i = 0; i < 256; i++) {
        gammaTable[i] = (uint8_t)(pow((float)i / 255.0, 2.8) * 255.0 + 0.5);
    }
}

// ================= СЕТЬ =================
AsyncWebServer server(80);
unsigned long lastFetchAttempt = 0;

void fetchPresetFromOrangePi() {
    unsigned long now = millis();
    // Опрашиваем сервер каждые 5 секунд
    if (now - lastFetchAttempt < 5000) return; 
    lastFetchAttempt = now;

    HTTPClient http;
    WiFiClient client;
    
    // ДОБАВЛЕНО: ?nocache=... чтобы заставить ESP и Nginx всегда скачивать свежий файл, 
    // а не брать его из кэша
    String url = "http://" + String(ORANGE_PI_IP) + "/api/led/active-preset?nocache=" + String(now);
    
    http.begin(client, url);
    http.setTimeout(1000);
    
    int httpCode = http.GET();
    if (httpCode == HTTP_CODE_OK) {
        int payloadSize = http.getSize();
        if (payloadSize > 0 && payloadSize <= BUFFER_SIZE) {
            WiFiClient* stream = http.getStreamPtr();
            size_t bytesRead = stream->readBytes(presetBuffer, payloadSize);

            if (bytesRead == payloadSize) {
                const PresetHeader* header = (const PresetHeader*)presetBuffer;
                if (header->magic == MAGIC_NUMBER && header->led_count == NUM_LEDS) {
                    
                    // 🆕 ОДНОКРАТНЫЙ расчет кумулятивной фазы при загрузке пресета
                    // Мы модифицируем данные прямо в presetBuffer, чтобы renderFrame работал максимально быстро
                    LedInfo* ledTable = (LedInfo*)(presetBuffer + sizeof(PresetHeader));
                    uint32_t current_phase = 0;
                    for (int i = 0; i < header->led_count; i++) {
                        current_phase += ledTable[i].phase_ms;
                        ledTable[i].phase_ms = current_phase; // Перезаписываем относительную на абсолютную
                    }

                    // Применяем пресет, если это первый запуск ИЛИ если ID пресета изменился
                    if (!hasPreset || header->preset_id != currentPresetId) {
                        hasPreset = true;
                        currentPresetId = header->preset_id;
                        startTime = millis(); // Сбрасываем таймер
                        Serial.printf("[NET] Preset %lu loaded from Orange Pi!\n", currentPresetId);
                    } 
                } else {
                    Serial.println("[NET] Error: Invalid binary header");
                }
            }
        }
    }
    http.end();
}

// ================= РЕНДЕРИНГ =================
void renderFrame() {
    uint32_t now = millis();

    if (!hasPreset) {
        uint8_t brightness = (uint8_t)(fabs(sin(now * 0.003)) * 255.0);
        uint8_t g = gammaTable[brightness];
        for (int i = 0; i < NUM_LEDS; i++) {
            strip.SetPixelColor(i, RgbColor(0, g, 0));
        }
        strip.Show();
        return;
    }

    const PresetHeader* header = (const PresetHeader*)presetBuffer;
    const LedInfo* ledTable = (const LedInfo*)(presetBuffer + sizeof(PresetHeader));
    const Frame* framesPool = (const Frame*)(presetBuffer + sizeof(PresetHeader) + (NUM_LEDS * sizeof(LedInfo)));

    for (int i = 0; i < header->led_count; i++) {
        const LedInfo& led = ledTable[i];
        if (led.frame_count == 0) {
            strip.SetPixelColor(i, RgbColor(0, 0, 0));
            continue;
        }

        // 🆕 Учитываем фазовый сдвиг конкретного диода
        uint32_t current_t = ((now - startTime) + led.phase_ms) % led.loop_duration_ms;

        const Frame* ledFrames = &framesPool[led.start_index];
        const Frame* prevFrame = &ledFrames[led.frame_count - 1];
        const Frame* nextFrame = &ledFrames[0];

        for (int j = 0; j < led.frame_count; j++) {
            if (ledFrames[j].t > current_t) {
                nextFrame = &ledFrames[j];
                prevFrame = (j == 0) ? &ledFrames[led.frame_count - 1] : &ledFrames[j - 1];
                break;
            }
        }

        // Интерполяция времени (без изменений)
        uint32_t dt = nextFrame->t - prevFrame->t;
        uint32_t elapsed = current_t - prevFrame->t;

        if (nextFrame->t <= prevFrame->t) {
            dt += led.loop_duration_ms;
            if (current_t < prevFrame->t) {
                elapsed += led.loop_duration_ms;
            }
        } else {
            if (current_t < prevFrame->t) {
                elapsed += led.loop_duration_ms;
            }
        }

        if (dt == 0) dt = 1;

        float k = (float)elapsed / (float)dt;
        if (k > 1.0) k = 1.0;
        if (k < 0.0) k = 0.0;

        // 🆕 ИНТЕРПОЛЯЦИЯ В ГАММА-ПРОСТРАНСТВЕ
        // Сначала применяем гамму к цветам кадров
        uint8_t prevR_gamma = gammaTable[prevFrame->r];
        uint8_t prevG_gamma = gammaTable[prevFrame->g];
        uint8_t prevB_gamma = gammaTable[prevFrame->b];
        
        uint8_t nextR_gamma = gammaTable[nextFrame->r];
        uint8_t nextG_gamma = gammaTable[nextFrame->g];
        uint8_t nextB_gamma = gammaTable[nextFrame->b];

        // Интерполируем в гамма-пространстве
        uint8_t r = prevR_gamma + (uint8_t)((nextR_gamma - prevR_gamma) * k);
        uint8_t g = prevG_gamma + (uint8_t)((nextG_gamma - prevG_gamma) * k);
        uint8_t b = prevB_gamma + (uint8_t)((nextB_gamma - prevB_gamma) * k);

        // Результат уже в гамма-пространстве, НЕ применяем gammaTable ещё раз
        strip.SetPixelColor(i, RgbColor(r, g, b));
    }
    strip.Show();
}

// ================= SETUP & LOOP =================
void setup() {
    Serial.begin(115200);
    delay(100);
    Serial.println("\n[SYS] WeMos D1 Mini Pro LED Controller Boot");

    buildGammaTable();
    strip.Begin();
    strip.Show();

    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    Serial.print("[NET] Connecting to WiFi");
    while (WiFi.status() != WL_CONNECTED) {
        delay(500);
        Serial.print(".");
    }
    Serial.println("\n[NET] Connected! IP: " + WiFi.localIP().toString());

    server.on("/status", HTTP_GET, [](AsyncWebServerRequest *request) {
        String json = "{";
        json += "\"preset_id\":" + String(currentPresetId) + ",";
        json += "\"free_heap\":" + String(ESP.getFreeHeap()) + ",";
        json += "\"uptime\":" + String(millis() / 1000) + ",";
        json += "\"rssi\":" + String(WiFi.RSSI());
        json += "}";
        request->send(200, "application/json", json);
    });

    server.on("/preset", HTTP_POST, [](AsyncWebServerRequest *request) {
        request->send(200, "text/plain", "OK");
    }, NULL, [](AsyncWebServerRequest *request, uint8_t *data, size_t len, size_t index, size_t total) {
        if (index == 0) {
            Serial.printf("[NET] Receiving preset: %u bytes\n", total);
            if (total > BUFFER_SIZE) {
                Serial.println("[NET] Error: Payload too large!");
                return;
            }
        }

        memcpy(presetBuffer + index, data, len);

        if (index + len == total) {
            const PresetHeader* header = (const PresetHeader*)presetBuffer;
            if (header->magic == MAGIC_NUMBER && header->led_count == NUM_LEDS) {
                hasPreset = true;
                currentPresetId = header->preset_id;
                startTime = millis();
                Serial.printf("[NET] Preset %lu applied via POST!\n", currentPresetId);
            } else {
                Serial.println("[NET] Error: Invalid binary header!");
                hasPreset = false;
            }
        }
    });

    server.onNotFound([](AsyncWebServerRequest *request) {
        request->send(404, "text/plain", "Not Found");
    });

    server.begin();
    Serial.println("[NET] HTTP Server started on port 80");
}

// ================= LOOP =================
void loop() {
    fetchPresetFromOrangePi();
    
    // 🛠 УБРАНО искусственное ограничение в 16 мс. 
    // Функция strip.Show() для 200 диодов занимает ~6-7 мс, 
    // что естественным образом ограничивает частоту кадров на уровне ~100-140 FPS. 
    // Это гарантирует максимально плавную анимацию без рывков.
    renderFrame();
    
    yield();
}