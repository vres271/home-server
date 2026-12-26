import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  computed,
  signal,
  ElementRef,
  viewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LedData, LedFrame } from '../../../core/models/led.model';
import { InputNumberModule } from 'primeng/inputnumber';
import { StepperInputComponent } from '../../../shared/stepper-input/stepper-input.component';

@Component({
  selector: 'app-timeline-editor',
  standalone: true,
  imports: [CommonModule, FormsModule, InputNumberModule, StepperInputComponent ],
  templateUrl: './timeline-editor.component.html',
  styleUrl: './timeline-editor.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TimelineEditorComponent {
  readonly leds = input.required<LedData[]>();
  readonly selectedIds = input.required<Set<number>>();
  readonly framesChange = output<LedData[]>();

  readonly trackRef = viewChild<ElementRef<HTMLElement>>('timelineTrack');

  // Адаптивный шаг для ФАЗЫ (учитываем отрицательные значения через Math.abs)
  readonly phaseStep = computed(() => {
    const val = Math.abs(this.masterLed()?.phase_ms ?? 0);
    if (val < 100) return 1;
    if (val < 1000) return 10;
    return 50;
  });

  // Адаптивный шаг для ВРЕМЕНИ КАДРА
  readonly frameTimeStep = computed(() => {
    const val = this.activeFrame()?.t ?? 0;
    if (val < 100) return 1;
    if (val < 1000) return 10;
    return 50;
  });

  // Адаптивный шаг для ДЛИТЕЛЬНОСТИ ЦИКЛА
  readonly loopDurationStep = computed(() => {
    const val = this.masterLed()?.loop_duration_ms ?? 5000;
    if (val < 500) return 10;
    if (val < 2000) return 50;
    return 100;
  });

  readonly colorPresets = [
    { name: 'Выкл', hex: '#000000' },
    { name: 'Теплый белый', hex: '#ffaa44' },
    { name: 'Холодный белый', hex: '#ffffff' },
    { name: 'Красный', hex: '#ff0000' },
    { name: 'Оранжевый', hex: '#ff5500' },
    { name: 'Желтый', hex: '#ffee00' },
    { name: 'Лаймовый', hex: '#88ff00' },
    { name: 'Зеленый', hex: '#00ff00' },
    { name: 'Бирюзовый', hex: '#00ffcc' },
    { name: 'Синий', hex: '#0044ff' },
    { name: 'Фиолетовый', hex: '#aa00ff' },
    { name: 'Розовый / Маджента', hex: '#ff0088' },
  ];

  readonly masterLed = computed(() => {
    const ids = Array.from(this.selectedIds());
    if (ids.length === 0) return null;
    return this.leds().find(l => l.id === ids[0]) || null;
  });

  readonly selectedCount = computed(() => this.selectedIds().size);

  // Локальный черновик кадров во время активного перетаскивания!
  // Пока он не null, UI читает данные из него, не дергая родителя
  private readonly draftFrames = signal<LedFrame[] | null>(null);

  readonly sortedFrames = computed(() => {
    const draft = this.draftFrames();
    if (draft !== null) {
      return [...draft].sort((a, b) => a.t - b.t);
    }
    const led = this.masterLed();
    if (!led || !led.frames) return [];
    return [...led.frames].sort((a, b) => a.t - b.t);
  });

  readonly selectedFrameT = signal<number | null>(null);

  readonly activeFrame = computed(() => {
    const t = this.selectedFrameT();
    if (t === null) return null;
    return this.sortedFrames().find(f => f.t === t) || null;
  });

  // Храним индекс перетаскиваемого кадра в исходном массиве, чтобы не терять его при перепрыгивании
  private draggingOriginalIndex: number | null = null;
  private hasDragged = false;

  readonly gradientBackground = computed(() => {
    const frames = this.sortedFrames();
    if (frames.length === 0) return '#121212';
    if (frames.length === 1) return `rgb(${frames[0].r}, ${frames[0].g}, ${frames[0].b})`;

    const loopDuration = this.masterLed()!.loop_duration_ms;
    const stops = frames.map(f => {
      const percent = (f.t / loopDuration) * 100;
      return `rgb(${f.r}, ${f.g}, ${f.b}) ${percent}%`;
    });

    return `linear-gradient(to right, ${stops.join(', ')})`;
  });

  // --- ПЕРЕТАСКИВАНИЕ ЧЕРЕЗ ЛОКАЛЬНЫЙ БУФЕР ---

  onMarkerPointerDown(t: number, event: PointerEvent) {
    event.stopPropagation();
    event.preventDefault();

    const master = this.masterLed();
    if (!master) return;

    // Копируем текущие кадры в локальный черновик
    const initialFrames = master.frames.map(f => ({ ...f }));
    const idx = initialFrames.findIndex(f => f.t === t);
    if (idx === -1) return;

    this.draftFrames.set(initialFrames);
    this.draggingOriginalIndex = idx;
    this.hasDragged = false;
    this.selectedFrameT.set(t);

    const trackEl = this.trackRef()?.nativeElement;
    if (trackEl) {
      try {
        trackEl.setPointerCapture(event.pointerId);
      } catch (e) {}
    }
  }

  onTrackPointerMove(event: PointerEvent) {
    if (this.draggingOriginalIndex === null) return;
    const trackEl = this.trackRef()?.nativeElement;
    const master = this.masterLed();
    const currentDraft = this.draftFrames();
    if (!trackEl || !master || !currentDraft) return;

    this.hasDragged = true;
    const rect = trackEl.getBoundingClientRect();
    const percent = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));

    const step = master.loop_duration_ms > 5000 ? 20 : 10;
    let targetT = Math.round((percent * master.loop_duration_ms) / step) * step;
    targetT = Math.max(0, Math.min(master.loop_duration_ms, targetT));

    // Проверяем, не занято ли это время другими маркерами в черновике
    while (currentDraft.some((f, i) => i !== this.draggingOriginalIndex && f.t === targetT)) {
      targetT = targetT < master.loop_duration_ms ? targetT + 1 : targetT - 1;
    }

    // Обновляем только локальный черновик (родитель не перерисовывается!)
    const updatedDraft = currentDraft.map((f, i) =>
      i === this.draggingOriginalIndex ? { ...f, t: targetT } : f
    );

    this.draftFrames.set(updatedDraft);
    this.selectedFrameT.set(targetT);
  }

  onTrackPointerUp(event: PointerEvent) {
    if (this.draggingOriginalIndex === null) return;

    const trackEl = this.trackRef()?.nativeElement;
    if (trackEl && trackEl.hasPointerCapture(event.pointerId)) {
      try {
        trackEl.releasePointerCapture(event.pointerId);
      } catch (e) {}
    }

    const finalDraft = this.draftFrames();
    const master = this.masterLed();

    // Сохраняем результат в родителя ОДИН РАЗ при отпускании
    if (finalDraft && master && this.hasDragged) {
      const sortedFinal = [...finalDraft].sort((a, b) => a.t - b.t);
      const selectedIds = this.selectedIds();

      // Применяем новую таймлайн-раскладку ко всем выделенным диодам
      // (сохраняя индивидуальные цвета других диодов, если они отличались по индексам)
      const draggedIdx = this.draggingOriginalIndex;
      const newTime = finalDraft[draggedIdx].t;

      const newLeds = this.leds().map(led => {
        if (!selectedIds.has(led.id)) return led;
        const updated = led.frames
          .map((f, i) => (i === draggedIdx ? { ...f, t: newTime } : f))
          .sort((a, b) => a.t - b.t);
        return { ...led, frames: updated };
      });

      this.framesChange.emit(newLeds);
    }

    // Очищаем черновик
    this.draggingOriginalIndex = null;
    this.draftFrames.set(null);
  }

  // --- ДЕЙСТВИЯ НА ТРЕКЕ ---

  onTrackClick(event: MouseEvent) {
    if (this.hasDragged) {
      this.hasDragged = false;
      return;
    }

    const track = event.currentTarget as HTMLElement;
    const rect = track.getBoundingClientRect();
    const percent = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    
    const loopDuration = this.masterLed()!.loop_duration_ms;
    const newT = Math.round((percent * loopDuration) / 50) * 50;
    
    const tolerance = loopDuration * 0.02;
    const existingFrame = this.sortedFrames().find(f => Math.abs(f.t - newT) <= tolerance);
    if (existingFrame) {
      this.selectedFrameT.set(existingFrame.t);
      return;
    }

    this.addFrameToSelected(newT);
  }

  // --- РЕДАКТИРОВАНИЕ КАДРОВ И ЦИКЛА ---

  onLoopDurationChange(newDuration: number | null) {
    if (!newDuration || newDuration < 100) return;
    const selectedIds = this.selectedIds();

    const newLeds = this.leds().map(led => {
      if (!selectedIds.has(led.id)) return led;
      const validFrames = led.frames.filter(f => f.t <= newDuration);
      return { ...led, loop_duration_ms: newDuration, frames: validFrames };
    });

    this.framesChange.emit(newLeds);
  }

  onTimeInputChange(newT: number | null) {
    const oldT = this.selectedFrameT();
    const master = this.masterLed();
    if (oldT === null || !master || newT === null || newT < 0 || newT > master.loop_duration_ms) return;

    let targetT = newT;
    const otherFrames = this.sortedFrames().filter(f => f.t !== oldT);
    while (otherFrames.some(f => f.t === targetT)) {
      targetT = targetT < master.loop_duration_ms ? targetT + 1 : targetT - 1;
    }

    const selectedIds = this.selectedIds();
    const newLeds = this.leds().map(led => {
      if (!selectedIds.has(led.id)) return led;
      const updatedFrames = led.frames
        .map(f => (f.t === oldT ? { ...f, t: targetT } : f))
        .sort((a, b) => a.t - b.t);
      return { ...led, frames: updatedFrames };
    });

    this.selectedFrameT.set(targetT);
    this.framesChange.emit(newLeds);
  }

  // Переключение на предыдущий (-1) или следующий (+1) кадр по кругу
  selectAdjacentFrame(direction: -1 | 1): void {
    const frames = this.sortedFrames();
    if (frames.length === 0) return;

    const currentT = this.selectedFrameT();
    const currentIndex = frames.findIndex(f => f.t === currentT);

    if (currentIndex === -1) {
      this.selectedFrameT.set(frames[0].t);
      return;
    }

    // Циклический переход: крайний правый -> крайний левый, и наоборот
    const nextIndex = (currentIndex + direction + frames.length) % frames.length;
    this.selectedFrameT.set(frames[nextIndex].t);
  }

  onPhaseChange(newPhase: number | null) {
    if (newPhase === null || newPhase === undefined || isNaN(newPhase)) return;
    const selectedIds = this.selectedIds();

    const newLeds = this.leds().map(led => {
      if (!selectedIds.has(led.id)) return led;
      return { ...led, phase_ms: newPhase };
    });

    this.framesChange.emit(newLeds);
  }

  onColorChange(hex: string) {
    const t = this.selectedFrameT();
    if (t === null) return;

    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);

    const selectedIds = this.selectedIds();
    const newLeds = this.leds().map(led => {
      if (!selectedIds.has(led.id)) return led;
      const newFrames = led.frames.map(f => (f.t === t ? { ...f, r, g, b } : f));
      return { ...led, frames: newFrames };
    });

    this.framesChange.emit(newLeds);
  }

  onDeleteFrame(t: number) {
    const selectedIds = this.selectedIds();
    const newLeds = this.leds().map(led => {
      if (!selectedIds.has(led.id)) return led;
      return { ...led, frames: led.frames.filter(f => f.t !== t) };
    });

    this.framesChange.emit(newLeds);
    this.selectedFrameT.set(null);
  }

  makeSeamlessLoop() {
    const master = this.masterLed();
    const frames = this.sortedFrames();
    if (!master || frames.length === 0) return;

    const first = frames[0];
    const endT = master.loop_duration_ms;
    const selectedIds = this.selectedIds();

    const newLeds = this.leds().map(led => {
      if (!selectedIds.has(led.id)) return led;
      const filtered = led.frames.filter(f => f.t !== endT);
      return {
        ...led,
        frames: [...filtered, { t: endT, r: first.r, g: first.g, b: first.b }].sort((a, b) => a.t - b.t)
      };
    });

    this.framesChange.emit(newLeds);
    this.selectedFrameT.set(endT);
  }

  private addFrameToSelected(t: number) {
    const selectedIds = this.selectedIds();
    const { r, g, b } = this.getInterpolatedColorAt(t);
    const newLeds = this.leds().map(led => {
      if (!selectedIds.has(led.id)) return led;
      const newFrames = [...led.frames, { t, r, g, b }].sort((a, b) => a.t - b.t);
      return { ...led, frames: newFrames };
    });
    this.framesChange.emit(newLeds);
    this.selectedFrameT.set(t);
  }
  private getInterpolatedColorAt(t: number): { r: number; g: number; b: number } {
    const frames = this.sortedFrames();
    if (frames.length === 0) return { r: 255, g: 255, b: 255 };
    if (t <= frames[0].t) return { r: frames[0].r, g: frames[0].g, b: frames[0].b };
    if (t >= frames[frames.length - 1].t) {
      const last = frames[frames.length - 1];
      return { r: last.r, g: last.g, b: last.b };
    }
    for (let i = 0; i < frames.length - 1; i++) {
      const f1 = frames[i];
      const f2 = frames[i + 1];
      if (t >= f1.t && t <= f2.t) {
        const ratio = (t - f1.t) / (f2.t - f1.t);
        return {
          r: Math.round(f1.r + (f2.r - f1.r) * ratio),
          g: Math.round(f1.g + (f2.g - f1.g) * ratio),
          b: Math.round(f1.b + (f2.b - f1.b) * ratio)
        };
      }
    }
    return { r: 255, g: 255, b: 255 };
  }
  rgbToHex(r: number, g: number, b: number): string {
    return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
  }
}
