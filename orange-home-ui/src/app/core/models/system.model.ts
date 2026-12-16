export interface SystemEnvironment {
  type: 'termux' | 'linux';
  isTermux: boolean;
}

export interface SystemCapabilities {
  reboot: boolean;
  shutdown: boolean;
  stopmedia: boolean;
  update: boolean;
}

export interface SystemStatus {
  environment: SystemEnvironment;
  capabilities: SystemCapabilities;
  enabled: boolean;
  actionInProgress: boolean;
  currentAction: 'reboot' | 'shutdown' | 'stopmedia' | null;
  time: string;
  uptimeSeconds: number | null;
  cpuTempCelsius: number | null;
}

export interface SystemHealth {
  ok: boolean;
  time: string;
}

export interface SystemActionResponse {
  accepted: boolean;
  action: 'reboot' | 'shutdown' | 'stopmedia';
  dryRun?: boolean;
  executeInSeconds: number;
  error?: string;
}

export interface UpdateCheckResponse {
  currentVersion: string | null;
  availableVersion: string | null;
  hasUpdate: boolean;
  downloadUrl: string | null;
}

export interface UpdateStatusResponse {
  status: 'idle' | 'checking' | 'downloading' | 'installing' | 'success' | 'error';
  currentVersion: string | null;
  availableVersion: string | null;
  message: string;
}

export interface UpdateInstallResponse {
  accepted: boolean;
  dryRun?: boolean;
  newVersion?: string;
  error?: string;
}