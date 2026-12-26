import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  input,
  output
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InputTextModule } from 'primeng/inputtext';

@Component({
  selector: 'app-stepper-input',
  standalone: true,
  imports: [CommonModule, FormsModule, InputTextModule],
  template: `
    <div class="stepper-wrapper">
      <button
        type="button"
        class="stepper-btn left"
        tabindex="-1"
        [disabled]="value() !== null && min() !== null && value()! <= min()!"
        (pointerdown)="startHold(-1, $event)"
        (pointerup)="stopHold()"
        (pointerleave)="stopHold()"
        (pointercancel)="stopHold()">
        <i class="pi pi-minus"></i>
      </button>

      <input
        pInputText
        type="number"
        [attr.inputmode]="isDecimal() ? 'decimal' : 'numeric'"
        [attr.step]="step() ?? 'any'"
        [placeholder]="placeholder()"
        class="stepper-field"
        [ngModel]="value()"
        (ngModelChange)="onManualInput($event)"
        (focus)="onFocus()"
        (blur)="onBlur($event)" />

      <button
        type="button"
        class="stepper-btn right"
        tabindex="-1"
        [disabled]="value() !== null && max() !== null && value()! >= max()!"
        (pointerdown)="startHold(1, $event)"
        (pointerup)="stopHold()"
        (pointerleave)="stopHold()"
        (pointercancel)="stopHold()">
        <i class="pi pi-plus"></i>
      </button>
    </div>
  `,
  styles: [`
    .stepper-wrapper {
      display: flex;
      align-items: center;
      width: 100%;
      height: 34px;
      background: var(--surface-ground, #18181b);
      border: 1px solid var(--surface-border, #3f3f46);
      border-radius: 6px;
      overflow: hidden;
    }

    .stepper-wrapper:focus-within {
      border-color: var(--primary-color, #38bdf8);
    }

    .stepper-btn {
      width: 24px;
      height: 100%;
      border: none;
      background: var(--surface-card, #27272a);
      color: var(--text-color, #e4e4e7);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      touch-action: manipulation;
      user-select: none;
    }

    .stepper-btn:active:not(:disabled) {
      background: var(--primary-color, #38bdf8);
      color: #000;
    }

    .stepper-btn:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    .stepper-btn .pi {
      font-size: 0.65rem;
    }

    .stepper-field {
      flex: 1;
      min-width: 0;
      width: 100%;
      height: 100%;
      border: none !important;
      box-shadow: none !important;
      background: transparent !important;
      text-align: center;
      padding: 0 2px !important;
      font-size: 0.85rem;
      color: var(--text-color, #fff);
      -moz-appearance: textfield;
    }

    .stepper-field::placeholder {
      color: var(--text-color-secondary, #71717a);
      opacity: 0.7;
    }

    .stepper-field::-webkit-outer-spin-button,
    .stepper-field::-webkit-inner-spin-button {
      -webkit-appearance: none;
      margin: 0;
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StepperInputComponent implements OnDestroy {
  readonly value = input.required<number | null>();
  readonly min = input<number | null>(null);
  readonly max = input<number | null>(null);
  readonly step = input<number | null>(null);
  readonly placeholder = input<string>('');
  readonly defaultValue = input<number | null>(null);
  readonly allowEmpty = input<boolean>(false);

  readonly valueChange = output<number | null>();
  readonly focused = output<void>();

  readonly isDecimal = computed(() => {
    const s = this.step();
    return s !== null && !Number.isInteger(s);
  });

  private holdTimeout: any;
  private holdInterval: any;

  ngOnDestroy(): void {
    this.stopHold();
  }

  startHold(direction: 1 | -1, event: PointerEvent): void {
    event.preventDefault();
    this.stopHold();

    // Если поле было пустым (null) — при первом клике по +/- активируем дефолтное значение
    if (this.value() === null && this.defaultValue() !== null) {
      this.valueChange.emit(this.defaultValue()!);
      return;
    }

    this.changeByStep(direction);

    this.holdTimeout = setTimeout(() => {
      this.holdInterval = setInterval(() => {
        this.changeByStep(direction);
      }, 85);
    }, 400);
  }

  stopHold(): void {
    clearTimeout(this.holdTimeout);
    clearInterval(this.holdInterval);
  }

  private changeByStep(direction: 1 | -1): void {
    const current = this.value() ?? 0;
    const explicitStep = this.step();

    let activeStep: number;
    if (explicitStep !== null && explicitStep > 0) {
      activeStep = explicitStep;
    } else {
      const absVal = Math.abs(current);
      activeStep = 10;
      if (absVal < 100 || (absVal === 100 && direction === -1 && current > 0)) {
        activeStep = 1;
      }
    }

    let next = this.roundToStepPrecision(current + direction * activeStep, activeStep);
    if (this.min() !== null) next = Math.max(this.min()!, next);
    if (this.max() !== null) next = Math.min(this.max()!, next);

    if (next !== current) {
      this.valueChange.emit(next);
    }
  }

  private roundToStepPrecision(val: number, step: number): number {
    const stepStr = step.toString();
    const decimalPart = stepStr.includes('.') ? stepStr.split('.')[1] : '';
    const precision = decimalPart.length;
    if (precision === 0) {
      return Math.round(val);
    }
    const factor = Math.pow(10, precision);
    return Math.round(val * factor) / factor;
  }

  onFocus(): void {
    if (this.value() === null && this.defaultValue() !== null) {
      this.valueChange.emit(this.defaultValue()!);
    }
    this.focused.emit();
  }

  onManualInput(val: number | null): void {
    if (val === null || val === undefined || isNaN(val)) {
      if (this.allowEmpty()) {
        this.valueChange.emit(null);
      }
      return;
    }
    let clamped = val;
    if (this.min() !== null) clamped = Math.max(this.min()!, clamped);
    if (this.max() !== null) clamped = Math.min(this.max()!, clamped);
    this.valueChange.emit(clamped);
  }

  onBlur(event: FocusEvent): void {
    const inputEl = event.target as HTMLInputElement;
    if (inputEl.value === '') {
      if (this.allowEmpty()) {
        this.valueChange.emit(null);
      } else {
        const fallback = this.min() !== null ? this.min()! : 0;
        inputEl.value = String(fallback);
        this.valueChange.emit(fallback);
      }
    }
  }
}
