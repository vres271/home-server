import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { BatteryStatus } from '../models/battery.model';

@Injectable({
  providedIn: 'root'
})
export class BatteryService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/battery';

  getCurrentStatus(): Observable<BatteryStatus> {
    return this.http.get<BatteryStatus>(`${this.baseUrl}/current`);
  }

  // Заглушка на будущее, когда будем делать графики
  getHistory(): Observable<BatteryStatus[]> {
    return this.http.get<BatteryStatus[]>(`${this.baseUrl}/history`);
  }
}