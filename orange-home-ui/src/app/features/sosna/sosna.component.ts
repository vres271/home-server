import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { ToastModule } from 'primeng/toast';
import { MessageService } from 'primeng/api';
import { LedService } from '../../core/services/led.service';
import { PresetPayload, LedData, PresetMeta } from '../../core/models/led.model';
import { LedGridComponent } from './led-grid/led-grid.component';
import { TimelineEditorComponent } from './timeline-editor/timeline-editor.component'; // <-- ИМПОРТ
import { TooltipModule } from 'primeng/tooltip';
import { PresetListComponent } from './preset-list/preset-list.component';

@Component({
  selector: 'app-sosna',
  standalone: true,
  imports: [
    CommonModule, 
    ButtonModule, 
    ToastModule, 
    LedGridComponent, 
    TimelineEditorComponent, 
    TooltipModule,
    PresetListComponent,
  ],
  providers: [MessageService],
  templateUrl: './sosna.component.html',
  styleUrl: './sosna.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class SosnaComponent implements OnInit {
  private readonly ledService = inject(LedService);
  private readonly messageService = inject(MessageService);

  readonly isLoading = signal<boolean>(false);
  readonly presets = signal<PresetMeta | null>(null);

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
        return timeB - timeA; // Новые первыми
      });
  });
  
  // Вычисляем имя текущего редактируемого пресета
  readonly editingPresetName = computed(() => {
    const id = this.editingPresetId();
    if (id === null) return null;
    
    const presets = this.presets();
    if (!presets) return null;
    
    return presets[id]?.name || null;
  });

  // 🆕 ГЛАВНОЕ СОСТОЯНИЕ РЕДАКТОРА
  // Инициализируем 200 пустых диодов
  readonly allLeds = signal<LedData[]>(
    Array.from({ length: 200 }, (_, i) => ({
      id: i,
      loop_duration_ms: 5000,
      frames: [],
      phase_ms: 0,
    }))
  );
  
  readonly selectedLedIds = signal<Set<number>>(new Set());
  readonly editingPresetId = signal<number | null>(null);

  ngOnInit(): void {
    this.loadPresets();
  }

  private loadPresets(): void {
    this.ledService.getPresets().subscribe({
      next: (data) => this.presets.set(data),
      error: (err) => console.error('Failed to load presets', err)
    });
  }

  // 🆕 Управление выделением
  toggleLedSelection(id: number): void {
    const newSet = new Set(this.selectedLedIds());
    if (newSet.has(id)) {
      newSet.delete(id);
    } else {
      newSet.add(id);
    }
    this.selectedLedIds.set(newSet);
  }

  selectAll(): void {
    const newSet = new Set<number>();
    for (let i = 0; i < 200; i++) newSet.add(i);
    this.selectedLedIds.set(newSet);
  }

  deselectAll(): void {
    this.selectedLedIds.set(new Set());
  }

  // Генерируем безопасный 32-битный ID (например, случайное число от 1 до 99999)
  private generatePresetId(): number {
    return Math.floor(Math.random() * 99999) + 1;
  }

  applyTestPreset(): void {
    this.sendPreset({
      preset_id: this.generatePresetId(),
      name: 'Тест: Красно-Зеленый',
      // loop_duration_ms удален отсюда
      leds: [
        {
          id: 0,
          loop_duration_ms: 2000, // <-- Добавлен сюда, для этого конкретного диода
          frames: [
            { t: 0, r: 255, g: 0, b: 0 },
            { t: 1000, r: 0, g: 255, b: 0 },
            { t: 2000, r: 255, g: 0, b: 0 }
          ]
        }
      ]
    });
  }

  applyRainbowPreset(): void {
    // Используем правильный тип вместо any[]
    const leds: { id: number; loop_duration_ms: number; frames: any[] }[] = []; 
    const loopDuration = 4000;

    for (let i = 0; i < 200; i++) {
      const phase = (i / 200) * Math.PI * 2;
      
      leds.push({
        id: i,
        loop_duration_ms: loopDuration, // <-- Добавлен сюда для каждого диода
        frames: [
          { 
            t: 0, 
            r: Math.floor((Math.sin(phase) * 0.5 + 0.5) * 255),
            g: Math.floor((Math.sin(phase + 2.094) * 0.5 + 0.5) * 255),
            b: Math.floor((Math.sin(phase + 4.188) * 0.5 + 0.5) * 255)
          },
          { 
            t: loopDuration / 2, 
            r: Math.floor((Math.sin(phase + Math.PI) * 0.5 + 0.5) * 255),
            g: Math.floor((Math.sin(phase + Math.PI + 2.094) * 0.5 + 0.5) * 255),
            b: Math.floor((Math.sin(phase + Math.PI + 4.188) * 0.5 + 0.5) * 255)
          },
          { 
            t: loopDuration, 
            r: Math.floor((Math.sin(phase) * 0.5 + 0.5) * 255),
            g: Math.floor((Math.sin(phase + 2.094) * 0.5 + 0.5) * 255),
            b: Math.floor((Math.sin(phase + 4.188) * 0.5 + 0.5) * 255)
          }
        ]
      });
    }

    this.sendPreset({
      preset_id: this.generatePresetId(),
      name: 'Радужная волна',
      // loop_duration_ms удален отсюда
      leds: leds
    });
  }

  private sendPreset(payload: PresetPayload): void {
    this.isLoading.set(true);
    
    this.ledService.activatePreset(payload).subscribe({
      next: () => {
        this.isLoading.set(false);
        // this.messageService.add({
        //   severity: 'success',
        //   summary: 'Успех',
        //   detail: `Пресет "${payload.name}" отправлен. ESP8266 применит его через ~5 сек.`
        // });
        this.loadPresets();
      },
      error: (err) => {
        this.isLoading.set(false);
        this.messageService.add({
          severity: 'error',
          summary: 'Ошибка',
          detail: 'Не удалось отправить пресет. Проверьте консоль.'
        });
        console.error('Led API Error:', err);
      }
    });
  }

  applySavedPreset(presetId: number): void {
    this.isLoading.set(true);
    
    this.ledService.activatePresetById(presetId).subscribe({
      next: () => {
        this.isLoading.set(false);
        // this.messageService.add({
        //   severity: 'success',
        //   summary: 'Успех',
        //   detail: `Пресет #${presetId} активирован. ESP8266 применит его через ~5 сек.`
        // });
      },
      error: (err) => {
        this.isLoading.set(false);
        this.messageService.add({
          severity: 'error',
          summary: 'Ошибка',
          detail: 'Не удалось активировать пресет.'
        });
        console.error('Led API Error:', err);
      }
    });
  }

  onFramesChange(updatedLeds: LedData[]): void {
    this.allLeds.set(updatedLeds);
  }

  // Загрузка пресета для редактирования
  editPreset(presetId: number): void {
    const presets = this.presets();
    if (!presets || !presets[presetId]) return;

    const presetData = presets[presetId];
    
    // Загружаем данные диодов в allLeds
    if (presetData.leds && Array.isArray(presetData.leds)) {
      this.allLeds.set(presetData.leds);
    } else {
      this.messageService.add({
        severity: 'warn',
        summary: 'Внимание',
        detail: 'Этот пресет был создан в старой версии и не содержит данных диодов. Создайте новый.'
      });
      return;
    }

    this.editingPresetId.set(presetId);
    // this.messageService.add({
    //   severity: 'info',
    //   summary: 'Редактирование',
    //   detail: `Загружен пресет "${presetData.name}". Изменения будут применены к нему.`
    // });
  }

  // Копирование пресета
  copyPreset(presetId: number): void {
    const presets = this.presets();
    if (!presets || !presets[presetId]) return;

    const presetData = presets[presetId];
    
    // Создаем копию с новым ID
    const newPresetId = this.generatePresetId();
    const newName = `${presetData.name} (копия)`;
    
    if (presetData.leds && Array.isArray(presetData.leds)) {
      // Загружаем копию в редактор
      this.allLeds.set(JSON.parse(JSON.stringify(presetData.leds)));
      this.editingPresetId.set(null); // Это новый пресет
      
      // Сразу сохраняем его
      this.sendPreset({
        preset_id: newPresetId,
        name: newName,
        leds: presetData.leds
      });
    }
  }

  // Удаление пресета
  deletePreset(presetId: number): void {
    if (!confirm('Вы уверены, что хотите удалить этот пресет?')) return;

    this.ledService.deletePreset(presetId).subscribe({
      next: () => {
        // this.messageService.add({
        //   severity: 'success',
        //   summary: 'Удалено',
        //   detail: `Пресет #${presetId} удален`
        // });
        
        // Если мы редактировали этот пресет, сбрасываем режим
        if (this.editingPresetId() === presetId) {
          this.editingPresetId.set(null);
        }
        
        this.loadPresets();
      },
      error: (err) => {
        this.messageService.add({
          severity: 'error',
          summary: 'Ошибка',
          detail: 'Не удалось удалить пресет'
        });
        console.error('Delete error:', err);
      }
    });
  }

  // Применение текущего состояния редактора
  applyCurrentState(): void {
    const editingId = this.editingPresetId();
    
    if (editingId !== null) {
      // Режим редактирования: перезаписываем существующий
      const presets = this.presets();
      const presetName = presets?.[editingId]?.name || `Пресет ${editingId}`;
      
      this.sendPreset({
        preset_id: editingId,
        name: presetName,
        leds: this.allLeds()
      });
    } else {
      // Создаем новый пресет
      const newId = this.generatePresetId();
      this.sendPreset({
        preset_id: newId,
        name: `Новый пресет ${newId}`,
        leds: this.allLeds()
      });
      this.editingPresetId.set(newId);
    }
  }

  // Сброс редактора
  resetEditor(): void {
    this.editingPresetId.set(null);
    this.allLeds.set(
      Array.from({ length: 200 }, (_, i) => ({
        id: i,
        loop_duration_ms: 5000,
        frames: []
      }))
    );
    this.selectedLedIds.set(new Set());
  }

}