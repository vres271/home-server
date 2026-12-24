import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  input,
  output,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { LedCellComponent } from '../led-cell/led-cell.component';
import { LedData, LedFrame } from '../../../core/models/led.model';

@Component({
  selector: 'app-led-grid',
  standalone: true,
  imports: [CommonModule, LedCellComponent],
  templateUrl: './led-grid.component.html',
  styleUrl: './led-grid.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LedGridComponent implements OnInit, OnDestroy {
  readonly leds = input.required<LedData[]>();
  readonly selectedIds = input.required<Set<number>>();
  readonly fps = input<number>(30); // Настраиваемый FPS (по умолчанию 30)
  readonly toggleSelect = output<number>();

  // Единая метка времени для всей сетки
  private readonly currentTime = signal<number>(Date.now());
  private animationFrameId = 0;
  private lastRenderTime = 0;

  readonly isAllSelected = computed(() => {
    const total = this.leds().length;
    return total > 0 && this.selectedIds().size === total;
  });

  // Предварительно считаем накопленную фазу и сортируем кадры только при изменении leds(),
  // чтобы не делать лишнюю работу 30 раз в секунду
  private readonly preparedLeds = computed(() => {
    let accumulatedPhase = 0;
    return this.leds().map(led => {
      accumulatedPhase += led.phase_ms ?? 0;
      const sortedFrames = led.frames?.length
        ? [...led.frames].sort((a, b) => a.t - b.t)
        : [];
      return {
        id: led.id,
        duration: led.loop_duration_ms || 5000,
        phaseOffset: accumulatedPhase,
        frames: sortedFrames
      };
    });
  });

  // Вычисляем цвета сразу для всех 200 диодов за один проход
  readonly renderedLeds = computed(() => {
    const now = this.currentTime();
    const list = this.preparedLeds();

    return list.map(item => ({
      id: item.id,
      color: this.calculateColor(item.frames, item.duration, now - item.phaseOffset)
    }));
  });

  ngOnInit(): void {
    const animate = (timestamp: number) => {
      const interval = 1000 / Math.max(1, this.fps());
      if (timestamp - this.lastRenderTime >= interval) {
        this.lastRenderTime = timestamp;
        this.currentTime.set(Date.now());
      }
      this.animationFrameId = requestAnimationFrame(animate);
    };
    this.animationFrameId = requestAnimationFrame(animate);
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.animationFrameId);
  }

  isSelected(id: number): boolean {
    if (this.isAllSelected()) return false;
    return this.selectedIds().has(id);
  }

  private calculateColor(frames: LedFrame[], duration: number, shiftedNow: number): string {
    if (frames.length === 0) return '#1a1a1a';
    if (frames.length === 1) {
      return `rgb(${frames[0].r}, ${frames[0].g}, ${frames[0].b})`;
    }

    const t = ((shiftedNow % duration) + duration) % duration;

    let prevFrame = frames[frames.length - 1];
    let nextFrame = frames[0];

    for (let i = 0; i < frames.length; i++) {
      if (frames[i].t > t) {
        nextFrame = frames[i];
        prevFrame = i === 0 ? frames[frames.length - 1] : frames[i - 1];
        break;
      }
    }

    let dt = nextFrame.t - prevFrame.t;
    if (dt <= 0) dt = duration;

    let elapsed = t - prevFrame.t;
    if (t < prevFrame.t) {
      elapsed = (duration - prevFrame.t) + t;
      dt = (duration - prevFrame.t) + nextFrame.t;
    }

    const k = Math.max(0, Math.min(1, elapsed / dt));

    const r = Math.round(prevFrame.r + (nextFrame.r - prevFrame.r) * k);
    const g = Math.round(prevFrame.g + (nextFrame.g - prevFrame.g) * k);
    const b = Math.round(prevFrame.b + (nextFrame.b - prevFrame.b) * k);

    return `rgb(${r}, ${g}, ${b})`;
  }
}
