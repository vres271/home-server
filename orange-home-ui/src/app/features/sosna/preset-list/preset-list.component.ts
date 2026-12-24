import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { TooltipModule } from 'primeng/tooltip';
import { PresetMeta } from '../../../core/models/led.model';
import { PresetPreviewComponent } from './preset-preview/preset-preview.component';

@Component({
  selector: 'app-preset-list',
  standalone: true,
  imports: [
    CommonModule,
    ButtonModule,
    TooltipModule,
    PresetPreviewComponent,
    ],
  templateUrl: './preset-list.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PresetListComponent {
  readonly presets = input<PresetMeta | null>(null);
  readonly activePresetId = input<number | null>(null);

  readonly apply = output<number>();
  readonly edit = output<number>();
  readonly copy = output<number>();
  readonly delete = output<number>();

  readonly sortedPresets = computed(() => {
    const raw = this.presets();
    if (!raw) return [];

    return Object.entries(raw)
      .map(([id, data]) => ({
        id: Number(id),
        ...data
      }))
      .sort((a, b) => {
        const timeA = new Date(a.created_at).getTime() || 0;
        const timeB = new Date(b.created_at).getTime() || 0;
        return timeB - timeA;
      });
  });
}
