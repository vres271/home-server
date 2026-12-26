import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { PresetPayload, PresetMeta, LedData, LedFrame } from '../models/led.model';

@Injectable({
  providedIn: 'root'
})
export class LedService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/led';
  private readonly totalLedsCount = 200;

  getPresets(): Observable<PresetMeta> {
    return this.http.get<PresetMeta>(`${this.baseUrl}/presets`).pipe(
      map(meta => this.expandPresetsMeta(meta))
    );
  }

  activatePreset(payload: PresetPayload): Observable<any> {
    const optimizedPayload: PresetPayload = {
      ...payload,
      leds: this.compressLeds(payload.leds)
    };
    return this.http.post(`${this.baseUrl}/presets`, optimizedPayload);
  }

  activatePresetById(preset_id: number): Observable<any> {
    return this.http.post(`${this.baseUrl}/presets/${preset_id}/activate`, {});
  }

  deletePreset(preset_id: number): Observable<any> {
    return this.http.delete(`${this.baseUrl}/presets/${preset_id}`);
  }

  // --- СЖАТИЕ И РАСПАКОВКА ТАЙМЛАЙНОВ ---

  /**
   * Если все диоды идентичны по циклу, фазе и кадрам — сворачивает массив в 1 шаблонный элемент.
   */
  private compressLeds(leds: LedData[]): LedData[] {
    if (!leds || leds.length <= 1) {
      return leds;
    }

    const firstSignature = this.getLedSignature(leds[0]);
    const allIdentical = leds.every(led => this.getLedSignature(led) === firstSignature);

    if (!allIdentical) {
      return leds;
    }

    const template = leds[0];
    return [
      {
        id: 0,
        loop_duration_ms: template.loop_duration_ms,
        phase_ms: template.phase_ms ?? 0,
        frames: [...template.frames].sort((a, b) => a.t - b.t)
      }
    ];
  }

  /**
   * Если пресет пришёл с 1 диодом — разворачивает его в 200 независимых копий для редактора.
   */
  private expandPresetsMeta(meta: PresetMeta): PresetMeta {
    if (!meta) return meta;

    const expanded: PresetMeta = {};

    for (const [key, preset] of Object.entries(meta)) {
      if (preset.leds && preset.leds.length === 1) {
        const template = preset.leds[0];
        const expandedLeds: LedData[] = Array.from(
          { length: this.totalLedsCount },
          (_, index) => ({
            id: index,
            loop_duration_ms: template.loop_duration_ms,
            phase_ms: template.phase_ms ?? 0,
            frames: (template.frames || []).map((f: LedFrame) => ({ ...f }))
          })
        );

        expanded[key] = {
          ...preset,
          leds: expandedLeds
        };
      } else {
        expanded[key] = preset;
      }
    }

    return expanded;
  }

  /**
   * Формирует строковый слепок настроек диода для точного сравнения.
   */
  private getLedSignature(led: LedData): string {
    const duration = led.loop_duration_ms;
    const phase = led.phase_ms ?? 0;
    const sortedFrames = [...(led.frames || [])].sort((a, b) => a.t - b.t);
    const framesStr = sortedFrames
      .map(f => `${f.t}:${f.r},${f.g},${f.b}`)
      .join(';');

    return `${duration}|${phase}|${framesStr}`;
  }
}
