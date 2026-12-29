import type { AnomalyType, ServiceData, LatencySample } from './chaos-types'

export const SERVICES_CONFIG = [
  { name: 'AuthService', baselineLatencyMs: 45, baseRequestVolume: 1200 },
  { name: 'PaymentService', baselineLatencyMs: 78, baseRequestVolume: 850 },
  { name: 'InventoryService', baselineLatencyMs: 32, baseRequestVolume: 2100 },
] as const

export const MAX_LATENCY_SAMPLES = 60
export const MAX_LOG_ENTRIES = 200
export const MAX_ANOMALY_HISTORY = 200

export function makeHealthyService(
  cfg: (typeof SERVICES_CONFIG)[number] = SERVICES_CONFIG[0]
): ServiceData {
  return {
    name: cfg.name,
    health: 'Healthy',
    latencyMs: cfg.baselineLatencyMs,
    baselineLatencyMs: cfg.baselineLatencyMs,
    requestVolume: cfg.baseRequestVolume,
    outagesPrevented: 0,
    isCrashed: false,
    anomaly: null,
  }
}

export function applyAnomalyToService(
  svc: ServiceData,
  type: AnomalyType,
  spikeLatencyMs?: number
): ServiceData {
  switch (type) {
    case '500_ERROR':
      return { ...svc, health: 'Down', anomaly: type }
    case 'LATENCY_SPIKE': {
      const spike = spikeLatencyMs ?? Math.floor(Math.random() * 4000) + 2000
      return { ...svc, health: 'Degraded', latencyMs: spike, anomaly: type }
    }
    case 'SERVICE_CRASH':
    case 'NETWORK_PARTITION':
      return {
        ...svc,
        health: 'Down',
        isCrashed: true,
        latencyMs: 0,
        requestVolume: 0,
        anomaly: type,
      }
  }
}

export function restartService(svc: ServiceData): ServiceData {
  const cfg = SERVICES_CONFIG.find((c) => c.name === svc.name)
  return {
    ...svc,
    health: 'Healthy',
    latencyMs: cfg?.baselineLatencyMs ?? svc.baselineLatencyMs,
    isCrashed: false,
    requestVolume: cfg?.baseRequestVolume ?? svc.requestVolume,
    anomaly: null,
  }
}

export function healService(svc: ServiceData, volumeJitter = 0): ServiceData {
  const cfg = SERVICES_CONFIG.find((c) => c.name === svc.name)
  const baseline = cfg?.baselineLatencyMs ?? svc.baselineLatencyMs
  const volume = (cfg?.baseRequestVolume ?? svc.requestVolume) + volumeJitter
  return {
    ...svc,
    health: 'Healthy',
    latencyMs: baseline,
    isCrashed: false,
    requestVolume: volume,
    outagesPrevented: svc.outagesPrevented + 1,
    anomaly: null,
  }
}

export function recoveryMessage(prev: AnomalyType | null): string {
  if (prev === 'SERVICE_CRASH') {
    return 'Self-healing worker successfully recycled worker pool. Service restarted and healthy.'
  }
  if (prev === 'NETWORK_PARTITION') {
    return 'Self-healing worker re-established network routes. Connectivity restored.'
  }
  if (prev === '500_ERROR') {
    return 'Self-healing worker performed automatic failover. Error rate normalized.'
  }
  return 'Self-healing worker scaled resources and restored baseline latency.'
}

export function appendBounded<T>(arr: T[], item: T, max: number): T[] {
  const next = [...arr, item]
  if (next.length > max) next.shift()
  return next
}

export function totalOutagesPrevented(services: { outagesPrevented: number }[]): number {
  return services.reduce((sum, s) => sum + s.outagesPrevented, 0)
}

export function nextTrafficVolume(svc: Pick<ServiceData, 'health' | 'requestVolume'>, delta: number): number {
  if (svc.health === 'Healthy') return Math.max(50, svc.requestVolume + delta)
  if (svc.health === 'Degraded') return Math.max(20, svc.requestVolume - Math.abs(delta))
  return svc.requestVolume
}

export function latencySampleForService(
  svc: ServiceData,
  now = Date.now(),
  jitter = 0
): LatencySample {
  const baseLatency = svc.isCrashed ? 0 : svc.latencyMs
  const applied = svc.health === 'Healthy' ? jitter : 0
  return {
    timestamp: now,
    latencyMs: Math.max(0, baseLatency + applied),
    baselineLatencyMs: svc.baselineLatencyMs,
  }
}

export function shouldHeal(startedAt: number | null | undefined, now: number, thresholdMs: number): boolean {
  if (!startedAt) return false
  return now - startedAt >= thresholdMs
}

// Fixed UTC reference for the initial sparkline window so SSR and client
// hydration render identical chart points. Live samples replace it after mount.
export const INITIAL_LATENCY_REFERENCE_TS = Date.UTC(2026, 0, 1, 0, 0, 0)

export function buildInitialLatencyHistory(
  referenceTs: number = INITIAL_LATENCY_REFERENCE_TS
): Record<string, LatencySample[]> {
  // Local mulberry32 state (never module-global mutable state).
  let state = 0x5eed1234
  const nextRand = () => {
    state += 0x6d2b79f5
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const map: Record<string, LatencySample[]> = {}
  for (const cfg of SERVICES_CONFIG) {
    map[cfg.name] = []
  }

  for (let i = MAX_LATENCY_SAMPLES - 1; i >= 0; i--) {
    const ts = referenceTs - i * 1000
    for (const cfg of SERVICES_CONFIG) {
      const jitter = Math.floor(nextRand() * 12 - 6)
      map[cfg.name].push({
        timestamp: ts,
        latencyMs: Math.max(1, cfg.baselineLatencyMs + jitter),
        baselineLatencyMs: cfg.baselineLatencyMs,
      })
    }
  }
  return map
}

export const MIN_HEAL_DURATION_MS = 8000
export const MAX_HEAL_DURATION_MS = 15000

export function healDurationMs(random: () => number = Math.random): number {
  return MIN_HEAL_DURATION_MS + random() * (MAX_HEAL_DURATION_MS - MIN_HEAL_DURATION_MS)
}

/**
 * Auto-injection (no explicit type) must never re-inject an already-unhealthy
 * service. Operator- and scenario-targeted injections pass an explicit type.
 */
export function canInjectAnomaly(
  svc: Pick<ServiceData, 'health'> | undefined,
  hasExplicitType: boolean
): svc is ServiceData {
  if (!svc) return false
  return svc.health === 'Healthy' || hasExplicitType
}

export interface ActiveIncident {
  startedAt: number
  healAfterMs: number
}

/**
 * Pure self-healing cycle: no state setters or logging inside React updaters.
 * Each incident's heal threshold is fixed when the incident starts, never
 * re-rolled on every tick.
 */
export function tickSelfHealing(
  services: ServiceData[],
  incidents: ReadonlyMap<string, ActiveIncident>,
  now: number,
  random: () => number = Math.random
): {
  services: ServiceData[]
  resolved: { name: string; prevAnomaly: AnomalyType | null }[]
  changed: boolean
} {
  let changed = false
  const resolved: { name: string; prevAnomaly: AnomalyType | null }[] = []

  const next = services.map((svc) => {
    if (svc.health === 'Healthy') {
      const jitterLatency = Math.floor(random() * 20 - 10)
      const jitterVolume = Math.floor(random() * 60 - 30)
      const latencyMs = Math.max(1, svc.baselineLatencyMs + jitterLatency)
      const requestVolume = Math.max(100, svc.requestVolume + jitterVolume)
      if (latencyMs !== svc.latencyMs || requestVolume !== svc.requestVolume) changed = true
      return { ...svc, latencyMs, requestVolume }
    }

    const incident = incidents.get(svc.name)
    const startedAt = incident ? incident.startedAt : null
    const thresholdMs = incident ? incident.healAfterMs : MIN_HEAL_DURATION_MS
    if (!shouldHeal(startedAt, now, thresholdMs)) return svc

    changed = true
    resolved.push({ name: svc.name, prevAnomaly: svc.anomaly })
    return healService(svc, Math.floor(random() * 200 - 100))
  })

  return { services: changed ? next : services, resolved, changed }
}
