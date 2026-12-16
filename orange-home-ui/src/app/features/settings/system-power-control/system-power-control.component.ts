import { ChangeDetectionStrategy, Component, OnInit, inject, signal, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { ToastModule } from 'primeng/toast';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { ConfirmationService, MessageService } from 'primeng/api';
import { Subject, takeUntil, timer } from 'rxjs';
import { SystemService } from '../../../core/services/system.service';
import { SystemStatus } from '../../../core/models/system.model';
import { DividerModule } from 'primeng/divider';

@Component({
  selector: 'app-system-power-control',
  standalone: true,
  imports: [
    CommonModule,
    ButtonModule,
    ConfirmDialogModule,
    ToastModule,
    ProgressSpinnerModule,
    DividerModule
  ],
  providers: [ConfirmationService, MessageService],
  templateUrl: './system-power-control.component.html',
  styleUrl: './system-power-control.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SystemPowerControlComponent implements OnInit, OnDestroy {
  private readonly systemService = inject(SystemService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly messageService = inject(MessageService);
  private readonly destroy$ = new Subject<void>();

  readonly status = signal<SystemStatus | null>(null);
  readonly loading = signal<boolean>(false);
  readonly actionInProgress = signal<boolean>(false);
  readonly waitingAction = signal<'reboot' | 'shutdown' | 'stopmedia' | null>(null);
  readonly serverOnline = signal<boolean>(true);

  private pollInterval = 3000;
  private maxPollAttempts = 60; // 3 минуты

  ngOnInit(): void {
    this.loadStatus();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  loadStatus(): void {
    this.loading.set(true);
    this.systemService.getStatus().subscribe({
      next: (status) => {
        this.status.set(status);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.messageService.add({
          severity: 'error',
          summary: 'Ошибка',
          detail: 'Не удалось получить статус системы'
        });
      }
    });
  }

  confirmReboot(): void {
    this.confirmationService.confirm({
      message: 'Сервер будет перезагружен. Продолжить?',
      header: 'Перезагрузка',
      icon: 'pi pi-refresh',
      acceptLabel: 'Перезагрузить',
      rejectLabel: 'Отмена',
      acceptButtonStyleClass: 'p-button-warn',
      accept: () => this.executeAction('reboot')
    });
  }

  confirmShutdown(): void {
    this.confirmationService.confirm({
      message: 'Сервер будет выключен. Убедитесь, что у вас есть способ включить его обратно. Продолжить?',
      header: 'Выключение',
      icon: 'pi pi-power-off',
      acceptLabel: 'Выключить',
      rejectLabel: 'Отмена',
      acceptButtonStyleClass: 'p-button-danger',
      accept: () => this.executeAction('shutdown')
    });
  }

  confirmStopmedia(): void {
    this.confirmationService.confirm({
      message: 'Все медиа-сервисы (qbittorrent, rclone, nginx, API) будут корректно остановлены. Это безопасный способ закрыть фоновые процессы Termux. Продолжить?',
      header: 'Остановка сервисов',
      icon: 'pi pi-stop-circle',
      acceptLabel: 'Остановить',
      rejectLabel: 'Отмена',
      acceptButtonStyleClass: 'p-button-warn',
      accept: () => this.executeAction('stopmedia')
    });
  }

  private executeAction(action: 'reboot' | 'shutdown' | 'stopmedia'): void {
    this.actionInProgress.set(true);

    const request$ = action === 'reboot'
      ? this.systemService.reboot()
      : action === 'shutdown'
      ? this.systemService.shutdown()
      : this.systemService.stopmedia();

    request$.subscribe({
      next: (response) => {
        if (response.accepted) {
          let summary = action === 'reboot' ? 'Перезагрузка' : action === 'shutdown' ? 'Выключение' : 'Остановка';
          let detail = 'Команда принята сервером.';

          if (action === 'stopmedia') {
            detail = 'Сервисы останавливаются. Теперь можно безопасно закрыть Termux.';
          } else if (response.dryRun) {
            detail = 'РЕЖИМ ОТЛАДКИ: Команда принята, но реальное выполнение заблокировано (dryRun).';
          }

          this.messageService.add({ severity: 'success', summary, detail });

          if (action === 'stopmedia') {
            this.waitingAction.set('stopmedia');
            this.serverOnline.set(false);
            this.actionInProgress.set(false);
          } else {
            this.startWaitingForServer(action);
          }
        } else {
          this.actionInProgress.set(false);
          this.messageService.add({
            severity: 'error',
            summary: 'Отказано',
            detail: response.error || 'Команда не была принята'
          });
        }
      },
      error: (err) => {
        this.actionInProgress.set(false);
        const errorMsg = err.status === 403 
          ? 'Действие запрещено в текущем окружении' 
          : 'Не удалось выполнить запрос';
          
        this.messageService.add({
          severity: 'error',
          summary: 'Ошибка',
          detail: errorMsg
        });
      }
    });
  }

  private startWaitingForServer(action: 'reboot' | 'shutdown'): void {
    this.waitingAction.set(action);
    this.serverOnline.set(false);

    if (action === 'shutdown') {
      this.messageService.add({
        severity: 'warn',
        summary: 'Выключение',
        detail: 'Сервер выключается. Обновите страницу вручную, когда включите его снова.'
      });
      this.actionInProgress.set(false);
      return;
    }

    let attempts = 0;
    timer(this.pollInterval, this.pollInterval)
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        attempts++;
        this.systemService.getHealth().subscribe({
          next: () => {
            this.waitingAction.set(null);
            this.serverOnline.set(true);
            this.actionInProgress.set(false);
            this.messageService.add({
              severity: 'success',
              summary: 'Сервер доступен',
              detail: 'Перезагрузка успешно завершена'
            });
            this.loadStatus();
            this.destroy$.next(); // Останавливаем поллинг
          },
          error: () => {
            if (attempts >= this.maxPollAttempts) {
              this.waitingAction.set(null);
              this.actionInProgress.set(false);
              this.messageService.add({
                severity: 'error',
                summary: 'Таймаут',
                detail: 'Превышено время ожидания ответа от сервера'
              });
              this.destroy$.next();
            }
          }
        });
      });
  }

  formatUptime(seconds: number | null): string {
    if (seconds === null) return 'неизвестно';
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return `${days}д ${hours}ч ${minutes}м`;
    if (hours > 0) return `${hours}ч ${minutes}м`;
    return `${minutes}м`;
  }

  formatTemp(temp: number | null): string {
    if (temp === null) return 'нет данных';
    return `${temp.toFixed(1)} °C`;
  }

  tempClass(temp: number | null): string {
    if (temp === null) return '';
    if (temp >= 65) return 'text-red-500 font-bold'; // PrimeNG/Tailwind классы
    if (temp >= 50) return 'text-yellow-500 font-bold';
    return 'text-green-500';
  }  
}