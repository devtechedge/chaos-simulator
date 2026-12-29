'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import type {
  ServiceData,
  LogEvent,
  AnomalyType,
  LatencySample,
  AnomalyHistoryEntry,
  ScenarioStep,
} from '@/lib/chaos-types'
import {
  SERVICES_CONFIG,
  MAX_LATENCY_SAMPLES,
  MAX_LOG_ENTRIES,
  MAX_ANOMALY_HISTORY,
  makeHealthyService,
  buildInitialLatencyHistory,
  healDurationMs,
  canInjectAnomaly,
  tickSelfHealing,
  recoveryMessage,
  appendBounded,
  totalOutagesPrevented,
  nextTrafficVolume,
  latencySampleForService,
  restartService,
  type ActiveIncident,
} from '@/lib/chaos-sim'
import { parseScenarioSteps, sanitizeScenarioName } from '@/lib/chaos-validation'

const ANOMALY_TYPES: AnomalyType[] = ['500_ERROR', 'LATENCY_SPIKE', 'SERVICE_CRASH']

function uid(): string {
  return Math.random().toString(36).slice(2, 11)
}

/** UTC HH:MM:SS without locale formatting or hour-24 edge cases. */
export function formatLogClock(ts: number): string {
  return new Date(ts).toISOString().slice(11, 19)
}

const INITIAL_SERVICES: ServiceData[] = SERVICES_CONFIG.map((cfg) => makeHealthyService(cfg))

export function useChaosEngine() {
  const [services, setServices] = useState<ServiceData[]>(INITIAL_SERVICES)
  const [latencyHistory, setLatencyHistory] = useState<Record<string, LatencySample[]>>(
    buildInitialLatencyHistory
  )
  const [anomalyHistory, setAnomalyHistory] = useState<AnomalyHistoryEntry[]>([])
  const [logs, setLogs] = useState<LogEvent[]>([])
  const [chaosEnabled, setChaosEnabled] = useState(true)
  const [activeScenario, setActiveScenario] = useState<{
    name: string
    currentStep: number
    totalSteps: number
  } | null>(null)

  // Refs mirror engine state for timer callbacks without re-subscribing intervals.
  const chaosEnabledRef = useRef(chaosEnabled)
  const servicesRef = useRef<ServiceData[]>(INITIAL_SERVICES)
  const incidentsRef = useRef<Map<string, ActiveIncident>>(new Map())
  const scenarioTimersRef = useRef<ReturnType<typeof setTimeout>[]>([])
  const bootLoggedRef = useRef(false)

  useEffect(() => {
    chaosEnabledRef.current = chaosEnabled
  }, [chaosEnabled])

  /** Pure commit: state updater only computes values, never logs or calls other setters. */
  const commitServices = useCallback((fn: (prev: ServiceData[]) => ServiceData[]) => {
    const next = fn(servicesRef.current)
    servicesRef.current = next
    setServices(next)
  }, [])

  // ============================================================
  // LOG SYSTEM
  // ============================================================

  const pushLog = useCallback(
    (level: LogEvent['level'], service: string, message: string): LogEvent => {
      const now = Date.now()
      const entry: LogEvent = {
        id: uid(),
        timestamp: formatLogClock(now),
        level,
        service,
        message,
      }
      setLogs((prev) => appendBounded(prev, entry, MAX_LOG_ENTRIES))
      return entry
    },
    []
  )

  // ============================================================
  // ANOMALY HISTORY
  // ============================================================

  const pushAnomalyStart = useCallback(
    (
      serviceName: string,
      type: AnomalyType,
      triggeredBy: 'auto' | 'manual' | 'scenario' = 'auto'
    ) => {
      const now = Date.now()
      const entry: AnomalyHistoryEntry = {
        id: uid(),
        serviceName,
        type,
        startedAt: now,
        resolvedAt: null,
        recoveryTimeMs: null,
        triggeredBy,
      }
      setAnomalyHistory((prev) => appendBounded(prev, entry, MAX_ANOMALY_HISTORY))
    },
    []
  )

  const markAnomalyResolved = useCallback((serviceName: string) => {
    const now = Date.now()
    setAnomalyHistory((prev) => {
      const next = [...prev]
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].serviceName === serviceName && next[i].resolvedAt === null) {
          next[i] = {
            ...next[i],
            resolvedAt: now,
            recoveryTimeMs: now - next[i].startedAt,
          }
          return next
        }
      }
      return prev
    })
  }, [])

  // ============================================================
  // LATENCY SAMPLER (reads mirror, never sets state inside another setter)
  // ============================================================

  const sampleAllLatencies = useCallback(() => {
    const now = Date.now()
    setLatencyHistory((prev) => {
      const next: Record<string, LatencySample[]> = {}
      for (const svc of servicesRef.current) {
        const jitter = svc.health === 'Healthy' ? Math.floor(Math.random() * 8 - 4) : 0
        const sample = latencySampleForService(svc, now, jitter)
        next[svc.name] = appendBounded(prev[svc.name] || [], sample, MAX_LATENCY_SAMPLES)
      }
      return next
    })
  }, [])

  // ============================================================
  // CHAOS INJECTOR
  // ============================================================

  const injectAnomaly = useCallback(
    (
      serviceName?: string,
      type?: AnomalyType,
      triggeredBy: 'auto' | 'manual' | 'scenario' = 'auto'
    ) => {
      const target =
        serviceName ||
        SERVICES_CONFIG[Math.floor(Math.random() * SERVICES_CONFIG.length)].name
      const anomalyType = type || ANOMALY_TYPES[Math.floor(Math.random() * ANOMALY_TYPES.length)]
      const current = servicesRef.current.find((s) => s.name === target)

      // Skip before recording history or timers: no phantom incidents, no reset heal clock.
      if (!canInjectAnomaly(current, type !== undefined)) return

      let logMessage = ''
      let nextService: ServiceData = current

      switch (anomalyType) {
        case '500_ERROR': {
          const errorRate = Math.floor(Math.random() * 60) + 40
          nextService = { ...current, health: 'Down', anomaly: '500_ERROR' }
          logMessage = `HTTP 500 Internal Server Error - ${errorRate}% of requests failing. Service marked DOWN.`
          break
        }
        case 'LATENCY_SPIKE': {
          const spikeLatency = Math.floor(Math.random() * 4000) + 2000
          nextService = {
            ...current,
            health: 'Degraded',
            latencyMs: spikeLatency,
            anomaly: 'LATENCY_SPIKE',
          }
          logMessage = `Latency spiked to ${spikeLatency}ms (baseline: ${current.baselineLatencyMs}ms). Service DEGRADED.`
          break
        }
        case 'SERVICE_CRASH': {
          nextService = {
            ...current,
            health: 'Down',
            isCrashed: true,
            latencyMs: 0,
            requestVolume: 0,
            anomaly: 'SERVICE_CRASH',
          }
          logMessage = 'Service CRASHED - process terminated unexpectedly. All traffic halted.'
          break
        }
        case 'NETWORK_PARTITION': {
          nextService = {
            ...current,
            health: 'Down',
            isCrashed: true,
            latencyMs: 0,
            requestVolume: 0,
            anomaly: 'NETWORK_PARTITION',
          }
          logMessage = 'MASSIVE NETWORK PARTITION - complete connectivity loss. Service unreachable.'
          break
        }
      }

      incidentsRef.current.set(target, {
        startedAt: Date.now(),
        healAfterMs: healDurationMs(),
      })
      commitServices((prev) => prev.map((s) => (s.name === target ? nextService : s)))
      pushAnomalyStart(target, anomalyType, triggeredBy)
      pushLog('CRITICAL', target, logMessage)
    },
    [commitServices, pushAnomalyStart, pushLog]
  )

  // ============================================================
  // SELF-HEALING RECOVERY WORKER
  // ============================================================

  const runSelfHealingCycle = useCallback(() => {
    const result = tickSelfHealing(
      servicesRef.current,
      incidentsRef.current,
      Date.now()
    )
    if (!result.changed) return

    commitServices(() => result.services)
    for (const item of result.resolved) {
      incidentsRef.current.delete(item.name)
      pushLog('RESOLVED', item.name, recoveryMessage(item.prevAnomaly))
      markAnomalyResolved(item.name)
    }
  }, [commitServices, pushLog, markAnomalyResolved])

  // ============================================================
  // TRAFFIC SIMULATOR
  // ============================================================

  const simulateTraffic = useCallback(() => {
    commitServices((prev) =>
      prev.map((svc) => {
        if (svc.health !== 'Healthy' && svc.health !== 'Degraded') return svc
        const delta =
          svc.health === 'Healthy'
            ? Math.floor(Math.random() * 80 - 40)
            : -Math.floor(Math.random() * 50)
        return { ...svc, requestVolume: nextTrafficVolume(svc, delta) }
      })
    )
  }, [commitServices])

  // ============================================================
  // SCENARIO RUNNER
  // ============================================================

  const clearScenarioTimers = useCallback(() => {
    for (const t of scenarioTimersRef.current) clearTimeout(t)
    scenarioTimersRef.current = []
  }, [])

  const runScenario = useCallback(
    (rawName: string, rawSteps: ScenarioStep[]) => {
      const steps = parseScenarioSteps(rawSteps)
      if (!steps) {
        pushLog('WARN', 'ChaosEngine', 'Scenario rejected: invalid steps or limits exceeded.')
        return
      }

      // Starting a new scenario cancels timers from any previous one.
      clearScenarioTimers()
      const name = sanitizeScenarioName(rawName)
      const timers: ReturnType<typeof setTimeout>[] = []
      scenarioTimersRef.current = timers

      pushLog('WARN', 'ChaosEngine', `SCENARIO STARTED: "${name}" - ${steps.length} step(s) queued.`)

      // Steps carry absolute offsets from scenario start (presets and builder agree).
      let lastOffsetMs = 0
      steps.forEach((step, index) => {
        lastOffsetMs = Math.max(lastOffsetMs, step.delayMs)
        const t = setTimeout(() => {
          pushLog(
            'INFO',
            'ChaosEngine',
            `Scenario step ${index + 1}/${steps.length}: inject ${step.type} on ${step.service}`
          )
          setActiveScenario({
            name,
            currentStep: index + 1,
            totalSteps: steps.length,
          })
          injectAnomaly(step.service, step.type, 'scenario')
        }, step.delayMs)
        timers.push(t)
      })

      const totalDuration = lastOffsetMs + 2000
      const completionTimer = setTimeout(() => {
        pushLog(
          'INFO',
          'ChaosEngine',
          `SCENARIO COMPLETE: "${name}" - all ${steps.length} step(s) executed.`
        )
        const dismissTimer = setTimeout(() => {
          setActiveScenario(null)
        }, 3000)
        timers.push(dismissTimer)
      }, totalDuration)
      timers.push(completionTimer)
    },
    [clearScenarioTimers, injectAnomaly, pushLog]
  )

  // ============================================================
  // USER ACTIONS
  // ============================================================

  const handleManualRestart = useCallback(
    (serviceName: string) => {
      const current = servicesRef.current.find((s) => s.name === serviceName)
      if (!current) return

      incidentsRef.current.delete(serviceName)
      commitServices((prev) =>
        prev.map((svc) => (svc.name === serviceName ? restartService(svc) : svc))
      )
      if (current.anomaly !== null) markAnomalyResolved(serviceName)
      pushLog(
        'INFO',
        serviceName,
        'Manual restart triggered by operator. Service forcefully recycled and restored to HEALTHY.'
      )
    },
    [commitServices, pushLog, markAnomalyResolved]
  )

  const handleTriggerPartition = useCallback(() => {
    pushLog('WARN', 'ChaosEngine', 'OPERATOR TRIGGERED: Massive Network Partition - all services affected!')
    for (const cfg of SERVICES_CONFIG) {
      injectAnomaly(cfg.name, 'NETWORK_PARTITION', 'manual')
    }
  }, [pushLog, injectAnomaly])

  const handleToggleChaos = useCallback(
    (enabled: boolean) => {
      chaosEnabledRef.current = enabled
      setChaosEnabled(enabled)
      pushLog('INFO', 'ChaosEngine', `Chaos Injector Engine ${enabled ? 'ENABLED' : 'DISABLED'} by operator.`)
    },
    [pushLog]
  )

  // ============================================================
  // INTERVALS - Start/Stop lifecycle
  // ============================================================

  useEffect(() => {
    if (!bootLoggedRef.current) {
      bootLoggedRef.current = true
      pushLog('INFO', 'ChaosEngine', 'System initialized. All 3 microservices reporting HEALTHY.')
      pushLog(
        'INFO',
        'ChaosEngine',
        'Self-healing recovery worker online. Monitoring service health every 5 seconds.'
      )
      pushLog('INFO', 'ChaosEngine', 'Chaos Injector Engine armed. First random anomaly in 30 seconds.')
    }

    const chaosInterval = setInterval(() => {
      if (chaosEnabledRef.current) {
        injectAnomaly()
      }
    }, 30000)

    const healerInterval = setInterval(() => {
      runSelfHealingCycle()
    }, 5000)

    const trafficInterval = setInterval(() => {
      simulateTraffic()
    }, 4000)

    const latencyInterval = setInterval(() => {
      sampleAllLatencies()
    }, 1000)

    return () => {
      clearInterval(chaosInterval)
      clearInterval(healerInterval)
      clearInterval(trafficInterval)
      clearInterval(latencyInterval)
      clearScenarioTimers()
    }
  }, [
    injectAnomaly,
    runSelfHealingCycle,
    simulateTraffic,
    sampleAllLatencies,
    pushLog,
    clearScenarioTimers,
  ])

  return {
    // State
    services,
    logs,
    latencyHistory,
    anomalyHistory,
    chaosEnabled,
    activeScenario,
    totalOutagesPrevented: totalOutagesPrevented(services),

    // Actions
    setChaosEnabled: handleToggleChaos,
    manualRestart: handleManualRestart,
    triggerPartition: handleTriggerPartition,
    injectAnomaly,
    runScenario,
  }
}
