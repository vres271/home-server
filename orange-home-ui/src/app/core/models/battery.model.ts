export interface BatteryStatus {
  charge_counter: number;
  current: number; // в микроамперах
  cycle: number;
  health: string; // "GOOD", "OVERHEAT", etc.
  level: number;
  percentage: number;
  plugged: string; // "UNPLUGGED", "AC", "USB", "WIRELESS"
  present: boolean;
  scale: number;
  status: string; // "CHARGING", "DISCHARGING", "FULL", "NOT_CHARGING"
  technology: string;
  temperature: number; // в Цельсиях
  timestamp: string;
  voltage: number; // в микровольтах
  error?: string; // На случай, если бэкенд вернет ошибку
}
