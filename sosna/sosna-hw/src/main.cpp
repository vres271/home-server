#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <ESPAsyncWebServer.h>    // 1. Сначала подключаем ESPAsyncWebServer

// 2. Сбрасываем конфликтующие enum-ы перед подключением WiFiManager,
// так как WiFiManager внутри себя подключает стандартный ESP8266WebServer.h
#define HTTP_ANY _WM_HTTP_ANY
#define HTTP_GET _WM_HTTP_GET
#define HTTP_HEAD _WM_HTTP_HEAD
#define HTTP_POST _WM_HTTP_POST
#define HTTP_PUT _WM_HTTP_PUT
#define HTTP_PATCH _WM_HTTP_PATCH
#define HTTP_DELETE _WM_HTTP_DELETE
#define HTTP_OPTIONS _WM_HTTP_OPTIONS
#include <WiFiManager.h>
#undef HTTP_ANY
#undef HTTP_GET
#undef HTTP_HEAD
#undef HTTP_POST
#undef HTTP_PUT
#undef HTTP_PATCH
#undef HTTP_DELETE
#undef HTTP_OPTIONS

#include <ESP8266HTTPClient.h>
#include <NeoPixelBus.h>
#include <math.h>

// ================= КОНФИГУРАЦИЯ =================
#define ORANGE_PI_IP "192.168.0.150"    // IP вашего Orange Pi
#define AP_NAME "Sosna-LED-Setup"       // Имя точки доступа для настройки Wi-Fi
// Сброс сохраенных данных WiFi:
// curl -X POST http://192.168.0.113/reset-wifi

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

bool applyLoadedBuffer() {
    const PresetHeader* header = (const PresetHeader*)presetBuffer;
    bool isValidCount = (header->led_count == NUM_LEDS || header->led_count == 1);

    if (header->magic != MAGIC_NUMBER || !isValidCount) {
        Serial.println("[NET] Error: Invalid binary header");
        return false;
    }

    // Всегда пересчитываем кумулятивную фазу, так как presetBuffer только что перезаписан из сети!
    if (header->led_count == NUM_LEDS) {
        LedInfo* ledTable = (LedInfo*)(presetBuffer + sizeof(PresetHeader));
        uint32_t current_phase = 0;
        for (int i = 0; i < NUM_LEDS; i++) {
            current_phase += ledTable[i].phase_ms;
            ledTable[i].phase_ms = current_phase;
        }
    }

    // Сбрасываем startTime только если пришёл действительно новый пресет
    if (!hasPreset || header->preset_id != currentPresetId) {
        hasPreset = true;
        currentPresetId = header->preset_id;
        startTime = millis();
        Serial.printf("[NET] Preset %lu loaded (mode: %u led_info)!\n", currentPresetId, header->led_count);
    }

    return true;
}

// ================= СЕТЬ =================
AsyncWebServer server(80);
volatile bool needFetchPreset = true; // true при старте -> скачает пресет сразу после подключения к Wi-Fi
uint32_t expectedPresetId = 0;
unsigned long lastRetryAttempt = 0;

void fetchPresetFromOrangePi() {
    if (!needFetchPreset) return;

    // Если сеть моргнула и загрузка не удалась, повторяем не чаще раза в 3 секунды
    unsigned long now = millis();
    if (now - lastRetryAttempt < 3000) return;
    lastRetryAttempt = now;

    HTTPClient http;
    WiFiClient client;
    
    String url = "http://" + String(ORANGE_PI_IP) + "/api/led/active-preset?nocache=" + String(now);
    Serial.println("[NET] Fetching preset from Orange Pi...");
    
    http.begin(client, url);
    http.setTimeout(1500);
    
    int httpCode = http.GET();
    if (httpCode == HTTP_CODE_OK) {
        int payloadSize = http.getSize();
        if (payloadSize > 0 && payloadSize <= BUFFER_SIZE) {
            WiFiClient* stream = http.getStreamPtr();
            size_t bytesRead = stream->readBytes(presetBuffer, payloadSize);

            if (bytesRead == (size_t)payloadSize) {
                if (applyLoadedBuffer()) {
                    needFetchPreset = false; // Успешно скачали, больше не опрашиваем до следующего /notify
                }
            }
        }
    } else {
        Serial.printf("[NET] Fetch failed, HTTP code: %d\n", httpCode);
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
    
    // ВАЖНО: смещение до framesPool зависит от фактического количества записей в ledTable (1 или 200)
    const Frame* framesPool = (const Frame*)(presetBuffer + sizeof(PresetHeader) + (header->led_count * sizeof(LedInfo)));
    const bool isSingleTemplate = (header->led_count == 1);

    for (int i = 0; i < NUM_LEDS; i++) {
        // Если пресет сжатый — все 200 диодов используют ledTable[0], а фаза накапливается как phase_ms * (i + 1)
        const LedInfo& led = isSingleTemplate ? ledTable[0] : ledTable[i];
        const uint32_t effectivePhase = isSingleTemplate ? (led.phase_ms * (uint32_t)(i + 1)) : led.phase_ms;

        if (led.frame_count == 0) {
            strip.SetPixelColor(i, RgbColor(0, 0, 0));
            continue;
        }

        uint32_t current_t = ((now - startTime) + effectivePhase) % led.loop_duration_ms;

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

        uint8_t prevR_gamma = gammaTable[prevFrame->r];
        uint8_t prevG_gamma = gammaTable[prevFrame->g];
        uint8_t prevB_gamma = gammaTable[prevFrame->b];
        
        uint8_t nextR_gamma = gammaTable[nextFrame->r];
        uint8_t nextG_gamma = gammaTable[nextFrame->g];
        uint8_t nextB_gamma = gammaTable[nextFrame->b];

        uint8_t r = prevR_gamma + (uint8_t)((nextR_gamma - prevR_gamma) * k);
        uint8_t g = prevG_gamma + (uint8_t)((nextG_gamma - prevG_gamma) * k);
        uint8_t b = prevB_gamma + (uint8_t)((nextB_gamma - prevB_gamma) * k);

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

    // Настройка Wi-Fi через WiFiManager
    WiFi.mode(WIFI_STA);
    WiFiManager wm;

    // Визуальная индикация: если запустился портал настройки — подсвечиваем гирлянду синим
    wm.setAPCallback([](WiFiManager *myWiFiManager) {
        Serial.println("[NET] Entered WiFi config mode! AP: " + myWiFiManager->getConfigPortalSSID());
        uint8_t blue = gammaTable[80]; // Неяркий комфортный синий
        for (int i = 0; i < NUM_LEDS; i++) {
            strip.SetPixelColor(i, RgbColor(0, 0, blue));
        }
        strip.Show();
    });

    // Таймаут портала (3 минуты): если свет моргнул и роутер грузится дольше ESP,
    // через 180 сек ESP перезагрузится и снова попробует подключиться к роутеру сама
    wm.setConfigPortalTimeout(180);

    if (!wm.autoConnect(AP_NAME)) {
        Serial.println("[NET] Failed to connect and hit timeout, restarting...");
        delay(1000);
        ESP.restart();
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

    server.on("/notify", HTTP_POST, [](AsyncWebServerRequest *request) {
        if (request->hasParam("preset_id")) {
            expectedPresetId = strtoul(request->getParam("preset_id")->value().c_str(), NULL, 10);
            Serial.printf("[NET] Push notification received! New preset_id: %lu\n", expectedPresetId);
        } else {
            Serial.println("[NET] Push notification received!");
        }
        
        needFetchPreset = true;
        lastRetryAttempt = 0;
        
        request->send(200, "text/plain", "OK");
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
            hasPreset = false;
            if (!applyLoadedBuffer()) {
                hasPreset = false;
            }
        }
    });

    // Опциональный эндпоинт для сброса настроек Wi-Fi по HTTP-запросу (если смените роутер)
    server.on("/reset-wifi", HTTP_POST, [](AsyncWebServerRequest *request) {
        request->send(200, "text/plain", "WiFi settings erased. Restarting...");
        delay(500);
        WiFi.disconnect(true);
        ESP.restart();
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