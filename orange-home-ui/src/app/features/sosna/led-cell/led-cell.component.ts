import { 
  ChangeDetectionStrategy, 
  Component, 
  input, 
  output, 
  effect,
  OnDestroy, 
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { LedData } from '../../../core/models/led.model';

@Component({
  selector: 'app-led-cell',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div 
      class="led-cell" 
      [class.selected]="isSelected()"
      [style.backgroundColor]="currentColor()"
      (click)="toggleSelect.emit(led().id)">
      <span class="led-id">{{ led().id }}</span>
    </div>
  `,
  styleUrl: './led-cell.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LedCellComponent implements OnDestroy {
  readonly led = input.required<LedData>();
  readonly isSelected = input.required<boolean>();
  readonly toggleSelect = output<number>();

  readonly currentColor = signal('#000000');
  private animationFrameId: number = 0;

  constructor() {
    // Запускаем анимацию при создании компонента
    this.startAnimation();
  }

  ngOnDestroy() {
    cancelAnimationFrame(this.animationFrameId);
    // Очистка effect не требуется, но RAF нужно остановить
  }

  private startAnimation() {
    const animate = () => {
      const color = this.calculateCurrentColor(this.led(), Date.now());
      if (this.currentColor() !== color) {
        this.currentColor.set(color)
        // Примечание: в строгом OnPush изменение свойства без сигнала не триггерит CD,
        // но здесь мы используем привязку к [style.backgroundColor], которая обновится 
        // при следующем цикле, или можно использовать signal. Для простоты оставим так, 
        // но лучше сделать currentColor = signal('#000000') и обновлять его.
      }
      this.animationFrameId = requestAnimationFrame(animate);
    };
    this.animationFrameId = requestAnimationFrame(animate);
  }

  private calculateCurrentColor(led: LedData, now: number): string {
    if (!led.frames || led.frames.length === 0) return '#000000';

    const t = now % led.loop_duration_ms;
    const frames = led.frames;
    
    // Находим prev и next кадры
    let prevFrame = frames[frames.length - 1];
    let nextFrame = frames[0];

    for (let i = 0; i < frames.length; i++) {
      if (frames[i].t > t) {
        nextFrame = frames[i];
        prevFrame = i === 0 ? frames[frames.length - 1] : frames[i - 1];
        break;
      }
    }

    // Интерполяция
    let dt = nextFrame.t - prevFrame.t;
    if (dt <= 0) dt = led.loop_duration_ms; // Защита от деления на 0

    let elapsed = t - prevFrame.t;
    if (t < prevFrame.t) {
      elapsed = (led.loop_duration_ms - prevFrame.t) + t;
      dt = (led.loop_duration_ms - prevFrame.t) + nextFrame.t;
    }

    let k = elapsed / dt;
    if (k > 1) k = 1;
    if (k < 0) k = 0;

    const r = Math.round(prevFrame.r + (nextFrame.r - prevFrame.r) * k);
    const g = Math.round(prevFrame.g + (nextFrame.g - prevFrame.g) * k);
    const b = Math.round(prevFrame.b + (nextFrame.b - prevFrame.b) * k);

    return `rgb(${r}, ${g}, ${b})`;
  }
}