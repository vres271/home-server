import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LedCellComponent } from '../led-cell/led-cell.component';
import { LedData } from '../../../core/models/led.model';

@Component({
  selector: 'app-led-grid',
  standalone: true,
  imports: [CommonModule, LedCellComponent],
  template: `
    <div class="led-grid">
      @for (led of leds(); track led.id) {
        <app-led-cell 
          [led]="led" 
          [isSelected]="isSelected(led.id)"
          (toggleSelect)="toggleSelect.emit($event)">
        </app-led-cell>
      }
    </div>
  `,
  styleUrl: './led-grid.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LedGridComponent {
  readonly leds = input.required<LedData[]>();
  readonly selectedIds = input.required<Set<number>>();
  readonly toggleSelect = output<number>();

  isSelected(id: number): boolean {
    return this.selectedIds().has(id);
  }
}