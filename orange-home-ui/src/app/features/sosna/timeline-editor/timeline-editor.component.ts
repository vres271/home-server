import { 
  ChangeDetectionStrategy, 
  Component, 
  input, 
  output, 
  computed, 
  signal 
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { LedData, LedFrame } from '../../../core/models/led.model';

@Component({
  selector: 'app-timeline-editor',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (masterLed()) {
      <div class="timeline-container">
        <div class="timeline-header">
          <span class="text-sm font-semibold text-500">
            Редактирование: {{ selectedCount() }} диод(ов) | 
            Цикл: {{ masterLed()!.loop_duration_ms }} мс
          </span>
        </div>

        <!-- Полоса таймлайна -->
        <div 
          class="timeline-track" 
          [style.background]="gradientBackground()"
          (click)="onTrackClick($event)">
          
          <!-- Маркеры кадров -->
          @for (frame of sortedFrames(); track frame.t) {
            <div 
              class="timeline-marker" 
              [style.left.%]="(frame.t / masterLed()!.loop_duration_ms) * 100"
              [class.active]="selectedFrameT() === frame.t"
              (click)="onMarkerClick(frame.t, $event)">
              
              <!-- Всплывающий выбор цвета (нативный, для простоты позиционирования) -->
                @for (frame of sortedFrames(); track frame.t) {
                    <div
                    class="timeline-marker"
                    [style.left.%]="(frame.t / masterLed()!.loop_duration_ms) * 100"
                    [class.active]="selectedFrameT() === frame.t"
                    (click)="onMarkerClick(frame.t, $event)">

                    <!-- Всплывающая панель с color picker и кнопкой удаления -->
                    @if (selectedFrameT() === frame.t) {
                        <div class="frame-controls-popup">
                        <input
                            type="color"
                            class="color-picker-popup"
                            [value]="rgbToHex(frame.r, frame.g, frame.b)"
                            (input)="onColorChange(frame.t, $event)"
                        >
                        <button
                            class="delete-frame-btn"
                            (click)="onDeleteFrame(frame.t, $event)"
                            title="Удалить кадр">
                            <i class="pi pi-trash"></i>
                        </button>
                        <button
                            class="close-popup-btn"
                            (click)="selectedFrameT.set(null)"
                            title="Закрыть">
                            <i class="pi pi-times"></i>
                        </button>
                        </div>
                    }
                    </div>
                }
            </div>
          }
        </div>

        <div class="flex justify-content-between text-xs text-500 mt-1">
          <span>0 мс</span>
          <span>{{ masterLed()!.loop_duration_ms / 2 }} мс</span>
          <span>{{ masterLed()!.loop_duration_ms }} мс</span>
        </div>
      </div>
    } @else {
      <div class="surface-card p-4 border-round text-center text-500">
        <i class="pi pi-mouse-pointer mr-2"></i>
        Выберите хотя бы один диод на сетке, чтобы редактировать его таймлайн.
      </div>
    }
  `,
  styleUrl: './timeline-editor.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TimelineEditorComponent {
  readonly leds = input.required<LedData[]>(); // Все диоды
  readonly selectedIds = input.required<Set<number>>();
  readonly framesChange = output<LedData[]>(); // Эмитим обновленный массив всех диодов

  // Вычисляем "мастер-диод" (первый выделенный)
  readonly masterLed = computed(() => {
    const ids = Array.from(this.selectedIds());
    if (ids.length === 0) return null;
    // Берем первый добавленный в Set (тот, на который кликнули первым)
    const firstId = ids[0]; 
    return this.leds().find(l => l.id === firstId) || null;
  });

  readonly selectedCount = computed(() => this.selectedIds().size);

  // Сортируем кадры мастер-диода по времени
  readonly sortedFrames = computed(() => {
    const led = this.masterLed();
    if (!led || !led.frames) return [];
    return [...led.frames].sort((a, b) => a.t - b.t);
    });

  // Сигнал для отслеживания, какой маркер сейчас редактируется
  readonly selectedFrameT = signal<number | null>(null);

  // Генерируем CSS градиент для фона таймлайна
  readonly gradientBackground = computed(() => {
    const frames = this.sortedFrames();
    if (frames.length === 0) return '#1a1a1a';
    if (frames.length === 1) return `rgb(${frames[0].r}, ${frames[0].g}, ${frames[0].b})`;

    const loopDuration = this.masterLed()!.loop_duration_ms;
    const stops = frames.map(f => {
      const percent = (f.t / loopDuration) * 100;
      return `rgb(${f.r}, ${f.g}, ${f.b}) ${percent}%`;
    });

    return `linear-gradient(to right, ${stops.join(', ')})`;
  });

  // --- ЛОГИКА ВЗАИМОДЕЙСТВИЯ ---

  onMarkerClick(t: number, event: MouseEvent) {
    event.stopPropagation(); // Чтобы не сработал клик по треку
    this.selectedFrameT.set(t);
  }

  onTrackClick(event: MouseEvent) {
    const track = event.currentTarget as HTMLElement;
    const rect = track.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const percent = Math.max(0, Math.min(1, clickX / rect.width));
    
    const loopDuration = this.masterLed()!.loop_duration_ms;
    // Округляем до ближайших 50 мс для удобства
    let newT = Math.round((percent * loopDuration) / 50) * 50;
    
    // Если попали точно в существующий кадр, просто выделяем его
    const existingFrame = this.sortedFrames().find(f => Math.abs(f.t - newT) < 10);
    if (existingFrame) {
      this.selectedFrameT.set(existingFrame.t);
      return;
    }

    // Добавляем новый кадр всем выделенным диодам
    this.addFrameToSelected(newT);
  }

  onColorChange(t: number, event: Event) {
    const hex = (event.target as HTMLInputElement).value;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);

    this.updateFrameColorForSelected(t, r, g, b);
  }

  onDeleteFrame(t: number, event: MouseEvent) {
    event.stopPropagation();
    
    const currentLeds = this.leds();
    const selectedIds = this.selectedIds();

    // Удаляем кадр со временем t из всех выделенных диодов
    const newLeds = currentLeds.map(led => {
      if (!selectedIds.has(led.id)) return led;

      const newFrames = led.frames.filter(f => f.t !== t);
      return { ...led, frames: newFrames };
    });

    this.framesChange.emit(newLeds);
    this.selectedFrameT.set(null); // Закрываем панель
  }

  private addFrameToSelected(t: number) {
    const currentLeds = this.leds();
    const selectedIds = this.selectedIds();
    
    // Находим цвет для нового кадра (интерполируем между соседними кадрами мастер-диода)
    // Для простоты пока берем цвет предыдущего кадра или белый, если это первый
    const frames = this.sortedFrames();
    let newR = 255, newG = 255, newB = 255;
    for (let i = frames.length - 1; i >= 0; i--) {
      if (frames[i].t <= t) {
        newR = frames[i].r; newG = frames[i].g; newB = frames[i].b;
        break;
      }
    }

    const newLeds = currentLeds.map(led => {
      if (!selectedIds.has(led.id)) return led;

      const newFrames = [...led.frames, { t, r: newR, g: newG, b: newB }];
      return { ...led, frames: newFrames.sort((a, b) => a.t - b.t) };
    });

    this.framesChange.emit(newLeds);
    this.selectedFrameT.set(t); // Сразу открываем пикер для нового кадра
  }

  private updateFrameColorForSelected(t: number, r: number, g: number, b: number) {
    const currentLeds = this.leds();
    const selectedIds = this.selectedIds();

    const newLeds = currentLeds.map(led => {
      if (!selectedIds.has(led.id)) return led;

      const newFrames = led.frames.map(f => 
        f.t === t ? { ...f, r, g, b } : f
      );
      return { ...led, frames: newFrames };
    });

    this.framesChange.emit(newLeds);
  }

  // Утилита для конвертации RGB в HEX для input type="color"
  rgbToHex(r: number, g: number, b: number): string {
    return "#" + [r, g, b].map(x => {
      const hex = x.toString(16);
      return hex.length === 1 ? "0" + hex : hex;
    }).join("");
  }
}