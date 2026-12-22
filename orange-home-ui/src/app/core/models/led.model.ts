export interface LedFrame {
  t: number;
  r: number;
  g: number;
  b: number;
}

export interface LedData {
  id: number;
  loop_duration_ms: number;
  phase_ms?: number; // Фазовый сдвиг в миллисекундах (по умолчанию 0)
  frames: LedFrame[];
}

export interface PresetPayload {
  preset_id: number;
  name: string;
  // loop_duration_ms удален отсюда, так как он теперь у каждого диода свой
  leds: LedData[];
}

export interface PresetMeta {
  [key: string]: {
    name: string;
    loop_duration_ms: number; // Оставляем для обратной совместимости, хотя теперь он внутри leds
    created_at: string;
    leds: LedData[]; // <-- ДОБАВИТЬ ЭТУ СТРОКУ
  };
}