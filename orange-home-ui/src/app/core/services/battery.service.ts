import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { BatteryStatus } from '../models/battery.model';
import { CURRENT_MOCK, HISTORY_MOCK } from './history';

@Injectable({
  providedIn: 'root'
})
export class BatteryService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = '/api/battery';

  getCurrentStatus(): Observable<BatteryStatus> {
    // return of(CURRENT_MOCK);
    return this.http.get<BatteryStatus>(`${this.baseUrl}/current`);
  }

  getHistory(): Observable<BatteryStatus[]> {
    // return of(HISTORY_MOCK);
    return this.http.get<BatteryStatus[]>(`${this.baseUrl}/history`);
  }
}