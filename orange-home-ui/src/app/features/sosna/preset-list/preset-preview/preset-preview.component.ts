import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TooltipModule } from 'primeng/tooltip';
import { LedData } from '../../../../core/models/led.model';

@Component({
  selector: 'app-preset-preview',
  standalone: true,
  imports: [CommonModule, TooltipModule],
  templateUrl: './preset-preview.component.html',
  styleUrl: './preset-preview.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PresetPreviewComponent {
  readonly leds = input<LedData[] | undefined>([]);
  
  // Настраиваемые размеры и размерность сетки
  readonly sizePx = input<number>(64);
  readonly rows = input<number>(8);
  readonly cols = input<number>(8);

  readonly play = output<void>();

  // Генерируем плоский массив из (rows * cols) CSS-цветов
  readonly gridColors = computed(() => {
    const ledsList = this.leds() || [];
    const numRows = Math.max(1, this.rows());
    const numCols = Math.max(1, this.cols());
    const emptyColor = '#1e1e24';

    // 1. Извлекаем уникальные цветовые последовательности (игнорируя время и фазу)
    const uniqueSequences: string[][] = [];
    const seenSignatures = new Set<string>();

    for (const led of ledsList) {
      if (!led.frames || led.frames.length === 0) continue;

      const sorted = [...led.frames].sort((a, b) => a.t - b.t);
      const hexColors = sorted.map(f => `rgb(${f.r}, ${f.g}, ${f.b})`);
      const signature = hexColors.join('|');

      if (!seenSignatures.has(signature)) {
        seenSignatures.add(signature);
        uniqueSequences.push(hexColors);
        if (uniqueSequences.length >= numRows) break; // Набрали максимум уникальных рядов
      }
    }

    // Если диоды вообще пустые — возвращаем темную заглушку
    if (uniqueSequences.length === 0) {
      return Array(numRows * numCols).fill(emptyColor);
    }

    // 2. Заполняем матрицу rows x cols
    const cells: string[] = [];
    for (let r = 0; r < numRows; r++) {
      // Берем последовательность по кругу (если уникальная одна — все ряды будут одинаковыми)
      const seq = uniqueSequences[r % uniqueSequences.length];
      
      for (let c = 0; c < numCols; c++) {
        // Повторяем цвета таймлайна по длине ряда
        cells.push(seq[c % seq.length]);
      }
    }

    return cells;
  });
}
