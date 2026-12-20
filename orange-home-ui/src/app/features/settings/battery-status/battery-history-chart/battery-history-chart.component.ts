import { 
  ChangeDetectionStrategy, 
  Component, 
  OnInit, 
  OnDestroy, 
  AfterViewInit, 
  inject, 
  signal, 
  ElementRef, 
  viewChild,
  effect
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
  
  private savedXMin: number | null = null;
  private savedXMax: number | null = null;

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

  constructor() {
    // Реагируем на появление контейнера в DOM
    effect(() => {
      const container = this.chartContainer();
      if (container && this.currentData.length > 0) {
        // Контейнер появился в DOM и данные уже загружены — инициализируем график
        this.initChart(this.currentData);
      }
    });
  }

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
        this.loading.set(false);
        
        if (data && data.length > 0) {
          this.currentData = data; // Сохраняем данные
          this.hasData.set(true);  // Это вызовет появление контейнера в DOM
          // effect() автоматически вызовет initChart, когда контейнер появится
        }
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

    // Определяем, мобильный ли это экран (ширина контейнера меньше 600px)
    const containerWidth = containerEl.clientWidth;
    const isMobile = containerWidth < 600;

    // Адаптивные параметры для осей
    const axisSpace = isMobile ? 28 : 50; // Резко уменьшаем отступ на мобильных
    const axisFont = isMobile ? "10px sans-serif" : "12px sans-serif";
    const xAxisSpace = isMobile ? 35 : 60;

    // На мобильных убираем месяц из времени, чтобы надпись была короче ("15, 12:00" вместо "15 дек, 12:00")
    const timeFormat: Intl.DateTimeFormatOptions = isMobile 
      ? { day: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };

    const opts: uPlot.Options = {
      width: containerEl.clientWidth || 800,
      height: 400,
      cursor: {
        drag: {
          x: false,          // Отключаем встроенное перетаскивание по X
          y: false,          // Отключаем встроенное перетаскивание по Y
          setScale: false    // Отключаем встроенный зум выделением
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
          space: xAxisSpace, 
          font: axisFont,
          values: (u, vals) => vals.map(v => new Date(v * 1000).toLocaleString('ru-RU', timeFormat)) 
        },
        { 
          scale: 'pct', stroke: '#3b82f6', show: visibility[1],
          space: axisSpace, font: axisFont,
          values: (u, vals) => vals.map(v => v + '%') 
        },
        { 
          scale: 'temp', stroke: '#f59e0b', side: 1, show: visibility[2],
          space: axisSpace, font: axisFont,
          values: (u, vals) => vals.map(v => v + '°C') 
        },
        { 
          scale: 'volt', stroke: '#10b981', side: 1, show: visibility[3],
          space: axisSpace, font: axisFont,
          values: (u, vals) => vals.map(v => v.toFixed(2) + 'V') 
        },
        { 
          scale: 'curr', stroke: '#8b5cf6', side: 1, show: visibility[4],
          space: axisSpace, font: axisFont,
          values: (u, vals) => vals.map(v => v.toFixed(2) + 'A') 
        },
        { 
          scale: 'plugged', stroke: '#ec4899', side: 1, show: visibility[5],
          space: axisSpace, font: axisFont,
          values: (u, vals) => vals.map(v => this.pluggedReverseMap[v] || '')
        },
        { 
          scale: 'status', stroke: '#06b6d4', side: 1, show: visibility[6],
          space: axisSpace, font: axisFont,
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
    
    // КРИТИЧЕСКИ ВАЖНО: Восстанавливаем зум и сдвиг, если они были сохранены
    if (this.savedXMin !== null && this.savedXMax !== null) {
      this.u.setScale('x', { min: this.savedXMin, max: this.savedXMax });
    }

    // Настраиваем зум и панорамирование (только один раз)
    this.setupZoomAndPan(containerEl);
    
    if (!this.resizeObserverAttached) {
      this.resizeObserver.observe(containerEl);
      this.resizeObserverAttached = true;
    }
    
  }

  toggleSeries(index: number): void {
    const currentVisibility = this.seriesVisibility();
    const newVisibility = [...currentVisibility];
    newVisibility[index] = !newVisibility[index];
    this.seriesVisibility.set(newVisibility);

    if (this.u && this.currentData.length > 0) {
      // 1. Сохраняем текущие границы масштаба (зум и сдвиг) перед пересозданием
      const xScale = this.u.scales['x'];
      if (xScale) {
        this.savedXMin = xScale.min ?? null;
        this.savedXMax = xScale.max ?? null;
      }

      // 2. Пересоздаем график. Конфигурация opts уже учитывает новый seriesVisibility()
      this.initChart(this.currentData);
    }
  }

  private setupZoomAndPan(containerEl: HTMLDivElement): void {
    if (this.zoomInitialized) return;

    // === ОБЪЯВЛЯЕМ ВСЕ ПЕРЕМЕННЫЕ СРАЗУ ===
    let isDragging = false;
    let dragStartX = 0;
    let dragStartMin = 0;
    let dragStartMax = 0;
    
    let touchStartX = 0;
    let touchStartMin = 0;
    let touchStartMax = 0;
    let initialDistance = 0;
    let initialMin = 0;
    let initialMax = 0;
    let focalValue = 0;

    // === ЗУМ КОЛЕСИКОМ МЫШИ ===
    containerEl.addEventListener('wheel', (e: WheelEvent) => {
      // Если идёт перетаскивание мышью — игнорируем колесико
      if (isDragging) return;
      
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
    
    // === ПАНОРАМИРОВАНИЕ МЫШЬЮ (ДЕСКТОП) ===
    
    containerEl.addEventListener('mousedown', (e: MouseEvent) => {
      if (!this.u) return;
      isDragging = true;
      dragStartX = e.clientX;
      const xScale = this.u.scales['x'];
      if (xScale) {
        dragStartMin = xScale.min ?? 0;
        dragStartMax = xScale.max ?? 0;
      }
      e.preventDefault();
    });
    
    containerEl.addEventListener('mousemove', (e: MouseEvent) => {
      if (!isDragging || !this.u) return;
      
      const dx = e.clientX - dragStartX;
      const rect = containerEl.getBoundingClientRect();
      const plotWidth = rect.width - 60;
      const range = dragStartMax - dragStartMin;
      
      // Переводим пиксели в значение оси X
      const dataDx = (dx / plotWidth) * range;
      
      this.u.setScale('x', {
        min: dragStartMin - dataDx,
        max: dragStartMax - dataDx
      });
    });
    
    containerEl.addEventListener('mouseup', () => {
      isDragging = false;
    });
    
    containerEl.addEventListener('mouseleave', () => {
      isDragging = false;
    });
    
    // === ПАНОРАМИРОВАНИЕ И ЗУМ ПАЛЬЦАМИ (МОБИЛЬНЫЙ) ===
    
    containerEl.addEventListener('touchstart', (e: TouchEvent) => {
      if (!this.u) return;
      
      if (e.touches.length === 1) {
        // Один палец — панорамирование
        touchStartX = e.touches[0].clientX;
        const xScale = this.u.scales['x'];
        if (xScale) {
          touchStartMin = xScale.min ?? 0;
          touchStartMax = xScale.max ?? 0;
        }
      } else if (e.touches.length === 2) {
        // Два пальца — зум
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        initialDistance = Math.sqrt(dx * dx + dy * dy);
        
        const xScale = this.u.scales['x'];
        if (xScale) {
          initialMin = xScale.min ?? 0;
          initialMax = xScale.max ?? 0;
          
          const rect = containerEl.getBoundingClientRect();
          const midTouchX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
          focalValue = this.u.posToVal(midTouchX, 'x') ?? ((initialMin + initialMax) / 2);
        }
      }
    }, { passive: false });
    
    containerEl.addEventListener('touchmove', (e: TouchEvent) => {
      if (!this.u) return;
      
      if (e.touches.length === 1 && touchStartX !== 0) {
        // Один палец — панорамирование
        e.preventDefault();
        const dx = e.touches[0].clientX - touchStartX;
        const rect = containerEl.getBoundingClientRect();
        const plotWidth = rect.width - 60;
        const range = touchStartMax - touchStartMin;
        
        const dataDx = (dx / plotWidth) * range;
        
        this.u.setScale('x', {
          min: touchStartMin - dataDx,
          max: touchStartMax - dataDx
        });
      } else if (e.touches.length === 2 && initialDistance > 0) {
        // Два пальца — зум
        e.preventDefault();
        
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const currentDistance = Math.sqrt(dx * dx + dy * dy);
        
        const scale = initialDistance / currentDistance;
        const currentRange = initialMax - initialMin;
        const newRange = currentRange * scale;
        
        const ratio = (focalValue - initialMin) / currentRange;
        const newMin = focalValue - (newRange * ratio);
        const newMax = focalValue + (newRange * (1 - ratio));
        
        this.u.setScale('x', { min: newMin, max: newMax });
      }
    }, { passive: false });
    
    containerEl.addEventListener('touchend', () => {
      touchStartX = 0;
      initialDistance = 0;
    });
    
    this.zoomInitialized = true;
  }


}