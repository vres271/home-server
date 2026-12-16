import { 
  ChangeDetectionStrategy, 
  Component, 
  OnInit, 
  OnDestroy, 
  AfterViewInit, 
  inject, 
  signal, 
  ElementRef, 
  viewChild 
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { ChipModule } from 'primeng/chip';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import uPlot from 'uplot';
import { BatteryService } from '../../../../core/services/battery.service';
import { BatteryStatus } from '../../../../core/models/battery.model';

@Component({
  selector: 'app-battery-history-chart',
  standalone: true,
  imports: [CommonModule, ButtonModule, ChipModule, ProgressSpinnerModule],
  templateUrl: './battery-history-chart.component.html',
  styleUrl: './battery-history-chart.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BatteryHistoryChartComponent implements OnInit, AfterViewInit, OnDestroy {
  private readonly batteryService = inject(BatteryService);
  
  readonly chartContainer = viewChild<ElementRef<HTMLDivElement>>('chartContainer');
  
  readonly loading = signal<boolean>(false);
  readonly hasData = signal<boolean>(false);

  private currentData: BatteryStatus[] = [];
  private currentOpts: uPlot.Options | null = null;
  private resizeObserverAttached = false;  
  private zoomInitialized = false;
  
  // Маппинги для преобразования строк в числа
  private readonly pluggedMap: Record<string, number> = {
    'UNPLUGGED': 0,
    'USB': 1,
    'AC': 2,
    'WIRELESS': 3
  };

  private readonly statusMap: Record<string, number> = {
    'DISCHARGING': 0,
    'NOT_CHARGING': 1,
    'CHARGING': 2,
    'FULL': 3
  };

  // Обратные маппинги для подписей на оси Y
  private readonly pluggedReverseMap: Record<number, string> = {
    0: 'Откл',
    1: 'USB',
    2: 'AC',
    3: 'Wireless'
  };

  private readonly statusReverseMap: Record<number, string> = {
    0: 'Разряд',
    1: 'Не заряж',
    2: 'Зарядка',
    3: 'Полный'
  };

  readonly seriesVisibility = signal<boolean[]>([true, true, true, false, false, false, false]);

  private u!: uPlot;
  private resizeObserver!: ResizeObserver;

  ngOnInit(): void {
    this.loadData();
  }

  ngAfterViewInit(): void {
    // Инициализация наблюдателя за размером контейнера для адаптивности
    this.resizeObserver = new ResizeObserver(() => {
      if (this.u && this.chartContainer()) {
        this.u.setSize({
          width: this.chartContainer()!.nativeElement.clientWidth,
          height: this.chartContainer()!.nativeElement.clientHeight || 350
        });
      }
    });
  }

  ngOnDestroy(): void {
    if (this.u) {
      this.u.destroy();
      this.u = undefined as any;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserverAttached = false;
    }
    this.zoomInitialized = false;
  }

  loadData(): void {
    this.loading.set(true);
    this.batteryService.getHistory().subscribe({
      next: (data) => {
        if (data && data.length > 0) {
          this.hasData.set(true);
          
          setTimeout(() => {
            this.initChart(data);
          }, 0);
          
        }
        this.loading.set(false);
      },
      error: (err) => {
        console.error('Ошибка загрузки истории батареи:', err);
        this.loading.set(false);
      }
    });
  }

  private initChart(data: BatteryStatus[]): void {
    this.currentData = data; // Сохраняем данные для пересоздания
    
    const containerEl = this.chartContainer()?.nativeElement;
    if (!containerEl) {
      console.error('Не удалось найти контейнер для графика!');
      return;
    }

    const times: number[] = [];
    const percentages: (number | null)[] = [];
    const temps: (number | null)[] = [];
    const voltages: (number | null)[] = [];
    const currents: (number | null)[] = [];
    const plugged: (number | null)[] = [];
    const status: (number | null)[] = [];

    data.forEach(d => {
      times.push(Math.floor(new Date(d.timestamp).getTime() / 1000));
      percentages.push(d.percentage);
      temps.push(d.temperature);
      voltages.push(d.voltage / 1000000);
      currents.push(d.current / 1000000);
      plugged.push(this.pluggedMap[d.plugged] ?? 0);
      status.push(this.statusMap[d.status] ?? 0);
    });

    const plotData: uPlot.AlignedData = [
      times,
      percentages,
      temps,
      voltages,
      currents,
      plugged,
      status
    ];

    const visibility = this.seriesVisibility();

    const opts: uPlot.Options = {
      width: containerEl.clientWidth || 800,
      height: 400,
      cursor: {
        drag: { 
          x: true, 
          y: false,
          setScale: false // Отключаем zoom-to-selection, включаем pan
        },
        focus: { prox: 15 }
      },
      scales: {
        x: { time: true },
        pct: { range: [0, 100] },
        temp: { range: [20, 50] },
        volt: { auto: true },
        curr: { auto: true },
        plugged: { range: [-0.5, 3.5] },
        status: { range: [-0.5, 3.5] }
      },
      axes: [
        {
          space: 60,
          values: (u, vals) => vals.map(v => new Date(v * 1000).toLocaleString('ru-RU', { 
            month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' 
          }))
        },
        { 
          scale: 'pct', 
          stroke: '#3b82f6', 
          show: visibility[1], // <-- Динамическая видимость
          values: (u, vals) => vals.map(v => v + '%') 
        },
        { 
          scale: 'temp', 
          stroke: '#f59e0b', 
          side: 1, 
          show: visibility[2], // <-- Динамическая видимость
          values: (u, vals) => vals.map(v => v + '°C') 
        },
        { 
          scale: 'volt', 
          stroke: '#10b981', 
          side: 1, 
          show: visibility[3], // <-- Динамическая видимость
          values: (u, vals) => vals.map(v => v.toFixed(2) + 'V') 
        },
        { 
          scale: 'curr', 
          stroke: '#8b5cf6', 
          side: 1, 
          show: visibility[4], // <-- Динамическая видимость
          values: (u, vals) => vals.map(v => v.toFixed(2) + 'A') 
        },
        { 
          scale: 'plugged', 
          stroke: '#ec4899', 
          side: 1, 
          show: visibility[5], // <-- Динамическая видимость
          values: (u, vals) => vals.map(v => this.pluggedReverseMap[v] || '')
        },
        { 
          scale: 'status', 
          stroke: '#06b6d4', 
          side: 1, 
          show: visibility[6], // <-- Динамическая видимость
          values: (u, vals) => vals.map(v => this.statusReverseMap[v] || '')
        }
      ],
      series: [
        {},
        { 
          label: 'Заряд, %', scale: 'pct', stroke: '#3b82f6', width: 2, fill: 'rgba(59, 130, 246, 0.1)',
          show: visibility[1]
        },
        { 
          label: 'Темп, °C', scale: 'temp', stroke: '#f59e0b', width: 2,
          show: visibility[2]
        },
        { 
          label: 'Напр, В', scale: 'volt', stroke: '#10b981', width: 2,
          show: visibility[3]
        },
        { 
          label: 'Ток, А', scale: 'curr', stroke: '#8b5cf6', width: 2,
          show: visibility[4]
        },
        { 
          label: 'Подключение', scale: 'plugged', stroke: '#ec4899', width: 2,
          paths: uPlot.paths.stepped!({ align: 1 }),
          show: visibility[5]
        },
        { 
          label: 'Статус', scale: 'status', stroke: '#06b6d4', width: 2,
          paths: uPlot.paths.stepped!({ align: 1 }),
          show: visibility[6]
        }
      ]
    };

    this.currentOpts = opts; // Сохраняем конфигурацию

    // Уничтожаем старый график, если он есть
    if (this.u) {
      this.u.destroy();
    }

    this.u = new uPlot(opts, plotData, containerEl);
    
    // Настраиваем зум и панорамирование (только один раз)
    this.setupZoomAndPan(containerEl);
    
    if (!this.resizeObserverAttached) {
      this.resizeObserver.observe(containerEl);
      this.resizeObserverAttached = true;
    }

    if (!this.resizeObserverAttached) {
      this.resizeObserver.observe(containerEl);
      this.resizeObserverAttached = true;
    }
    
    console.log('График uPlot успешно инициализирован!');
  }

  toggleSeries(index: number): void {
    const currentVisibility = this.seriesVisibility();
    const newVisibility = [...currentVisibility];
    newVisibility[index] = !newVisibility[index];
    this.seriesVisibility.set(newVisibility);

    // Пересоздаём график с новой видимостью серий и осей
    if (this.currentData.length > 0) {
      this.initChart(this.currentData);
    }
  }

  private setupZoomAndPan(containerEl: HTMLDivElement): void {
    if (this.zoomInitialized) return; // Инициализируем только один раз
    
    // Зум колесиком мыши
    containerEl.addEventListener('wheel', (e: WheelEvent) => {
      e.preventDefault();
      
      if (!this.u) return;
      
      const xScale = this.u.scales['x'];
      if (!xScale) return;
      
      const minX = xScale.min ?? 0;
      const maxX = xScale.max ?? 0;
      const range = maxX - minX;
      
      const rect = containerEl.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const plotWidth = rect.width - 60;
      const mouseRatio = Math.max(0, Math.min(1, mouseX / plotWidth));
      
      const zoomFactor = e.deltaY > 0 ? 1.1 : 0.9;
      const newRange = range * zoomFactor;
      
      const newMinX = minX - (newRange - range) * mouseRatio;
      const newMaxX = newMinX + newRange;
      
      this.u.setScale('x', { min: newMinX, max: newMaxX });
    }, { passive: false });
    
    // Pinch-to-zoom для мобильных
    let initialDistance = 0;
    let initialRange = 0;
    
    containerEl.addEventListener('touchstart', (e: TouchEvent) => {
      if (e.touches.length === 2 && this.u) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        initialDistance = Math.sqrt(dx * dx + dy * dy);
        
        const xScale = this.u.scales['x'];
        if (xScale) {
          initialRange = (xScale.max ?? 0) - (xScale.min ?? 0);
        }
      }
    }, { passive: false });
    
    containerEl.addEventListener('touchmove', (e: TouchEvent) => {
      if (e.touches.length === 2 && this.u && initialDistance > 0) {
        e.preventDefault();
        
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const currentDistance = Math.sqrt(dx * dx + dy * dy);
        
        const scale = initialDistance / currentDistance;
        const newRange = initialRange * scale;
        
        const xScale = this.u.scales['x'];
        if (xScale) {
          const centerX = ((xScale.min ?? 0) + (xScale.max ?? 0)) / 2;
          this.u.setScale('x', { 
            min: centerX - newRange / 2, 
            max: centerX + newRange / 2 
          });
        }
      }
    }, { passive: false });
    
    containerEl.addEventListener('touchend', () => {
      initialDistance = 0;
    });
    
    this.zoomInitialized = true;
  }

}