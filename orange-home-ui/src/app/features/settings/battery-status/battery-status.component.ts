import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { CardModule } from 'primeng/card';
import { TagModule } from 'primeng/tag';
import { MessageService } from 'primeng/api';
import { ToastModule } from 'primeng/toast';
import { BatteryService } from '../../../core/services/battery.service';
import { BatteryStatus } from '../../../core/models/battery.model';
import { DividerModule } from 'primeng/divider';
import { BatteryHistoryChartComponent } from './battery-history-chart/battery-history-chart.component';

@Component({
  selector: 'app-battery-status',
  standalone: true,
  imports: [
    CommonModule,
    ButtonModule,
    ProgressSpinnerModule,
    CardModule,
    TagModule,
    ToastModule,
    DividerModule,
    BatteryHistoryChartComponent,
  ],
  providers: [MessageService],
  templateUrl: './battery-status.component.html',
  styleUrl: './battery-status.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BatteryStatusComponent implements OnInit {
  private readonly batteryService = inject(BatteryService);
  private readonly messageService = inject(MessageService);

  readonly status = signal<BatteryStatus | null>(null);
  readonly loading = signal<boolean>(false);
  readonly showChart = signal<boolean>(false);

  ngOnInit(): void {
    this.loadStatus();
  }

  loadStatus(): void {
    this.loading.set(true);
    this.batteryService.getCurrentStatus().subscribe({
      next: (data) => {
        this.status.set(data);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.messageService.add({
          severity: 'error',
          summary: 'Ошибка',
          detail: 'Не удалось получить данные о батарее'
        });
      }
    });
  }

  // Хелперы для UI
  getBatteryIcon(): string {
    const s = this.status();
    if (!s) return 'pi pi-question-circle';
    if (s.plugged !== 'UNPLUGGED' && s.status === 'CHARGING') return 'pi pi-bolt';
    if (s.percentage >= 80) return 'pi pi-battery-full';
    if (s.percentage >= 30) return 'pi pi-battery-half';
    return 'pi pi-battery-empty';
  }

  getHealthSeverity(health: string): 'success' | 'warn' | 'danger' | 'info' {
    if (health === 'GOOD') return 'success';
    if (health === 'OVERHEAT' || health === 'DEAD') return 'danger';
    return 'warn';
  }

  formatTemp(temp: number): string {
    return `${temp.toFixed(1)} °C`;
  }

  formatCurrent(microAmps: number): string {
    const amps = microAmps / 1000000;
    return `${amps > 0 ? '+' : ''}${amps.toFixed(2)} A`;
  }

  formatVoltage(microVolts: number): string {
    return `${(microVolts / 1000000).toFixed(2)} V`;
  }

  toggleChart(): void {
    this.showChart.update(v => !v);
  }

}