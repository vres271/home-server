import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-led-cell',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './led-cell.component.html',
  styleUrl: './led-cell.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LedCellComponent {
  readonly id = input.required<number>();
  readonly color = input.required<string>();
  readonly isSelected = input.required<boolean>();
  readonly toggleSelect = output<number>();
}
