import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { PresetPayload, PresetMeta } from '../models/led.model';

@Injectable({
  providedIn: 'root'
})
export class LedService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/led';

  getPresets(): Observable<PresetMeta> {
    return this.http.get<PresetMeta>(`${this.baseUrl}/presets`);
  }

  activatePreset(payload: PresetPayload): Observable<any> {
    return this.http.post(`${this.baseUrl}/presets`, payload);
  }

  activatePresetById(preset_id: number): Observable<any> {
    return this.http.post(`${this.baseUrl}/presets/${preset_id}/activate`, {});
  }

  deletePreset(preset_id: number): Observable<any> {
    return this.http.delete(`${this.baseUrl}/presets/${preset_id}`);
  }

}