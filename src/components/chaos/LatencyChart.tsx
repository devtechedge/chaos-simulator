'use client'

import { useMemo } from 'react'
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Area,
  ComposedChart,
} from 'recharts'
import type { LatencySample, ServiceData } from '@/lib/chaos-types'
import { SERVICE_META, SERVICE_NAMES } from '@/lib/chaos-types'

interface Props {
  latencyHistory: Record<string, LatencySample[]>
  services: ServiceData[]
}

function formatTime(ts: number) {
  const d = new Date(ts)
  return `${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`
}

export function LatencyChart({ latencyHistory, services }: Props) {
  // Merge all services into a single chart-data array in one O(samples) pass
  // per service instead of re-scanning each series with .find() per timestamp.
  const chartData = useMemo(() => {
    const byTimestamp = new Map<number, Record<string, number | string>>()
    for (const name of SERVICE_NAMES) {
      const samples = latencyHistory[name] || []
      for (const s of samples) {
        let row = byTimestamp.get(s.timestamp)
        if (!row) {
          row = { timestamp: s.timestamp, time: formatTime(s.timestamp) }
          byTimestamp.set(s.timestamp, row)
        }
        row[name] = s.latencyMs
      }
    }
    const rows = Array.from(byTimestamp.values()).sort(
      (a, b) => Number(a.timestamp) - Number(b.timestamp)
    )
    return rows.map((row) => {
      const out = { ...row }
      for (const name of SERVICE_NAMES) {
        if (out[name] === undefined) out[name] = 0
      }
      return out
    })
  }, [latencyHistory])

  const maxLatency = useMemo(() => {
    let max = 200
    for (const name of SERVICE_NAMES) {
      const samples = latencyHistory[name] || []
      for (const s of samples) {
        if (s.latencyMs > max) max = s.latencyMs
      }
    }
    return Math.ceil(max * 1.15)
  }, [latencyHistory])

  return (
    <div className="w-full h-[260px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartData} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
          <defs>
            {SERVICE_NAMES.map((name) => (
              <linearGradient key={name} id={`grad-${name}`} x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={SERVICE_META[name].color}
                  stopOpacity={0.4}
                />
                <stop
                  offset="100%"
                  stopColor={SERVICE_META[name].color}
                  stopOpacity={0}
                />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid strokeDasharray="3 6" stroke="rgba(255,255,255,0.05)" />
          <XAxis
            dataKey="time"
            stroke="#475569"
            fontSize={10}
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
            minTickGap={50}
          />
          <YAxis
            stroke="#475569"
            fontSize={10}
            tickLine={false}
            axisLine={false}
            domain={[0, maxLatency]}
            tickFormatter={(v) => `${v}ms`}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: 'rgba(13, 18, 32, 0.95)',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: '8px',
              fontSize: '11px',
              color: '#e2e8f0',
            }}
            labelStyle={{ color: '#94a3b8' }}
            formatter={(value: number, name: string) => [
              `${value}ms`,
              name,
            ]}
          />
          <ReferenceLine
            y={500}
            stroke="rgba(239,68,68,0.4)"
            strokeDasharray="4 4"
            label={{
              value: 'SLO threshold',
              position: 'insideTopRight',
              fill: 'rgba(239,68,68,0.6)',
              fontSize: 9,
            }}
          />
          {SERVICE_NAMES.map((name) => {
            const svc = services.find((s) => s.name === name)
            const isDown = svc?.health === 'Down'
            const color = SERVICE_META[name].color
            return (
              <Area
                key={`area-${name}`}
                type="monotone"
                dataKey={name}
                stroke={color}
                strokeWidth={isDown ? 1.5 : 2}
                strokeOpacity={isDown ? 0.4 : 1}
                fill={`url(#grad-${name})`}
                fillOpacity={isDown ? 0.1 : 0.5}
                isAnimationActive={false}
                dot={false}
                activeDot={{ r: 4, fill: color, stroke: '#0a0e17', strokeWidth: 2 }}
              />
            )
          })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

// Smaller per-service sparkline variant for embedding in service cards
export function ServiceSparkline({ samples, color }: { samples: LatencySample[]; color: string }) {
  const data = useMemo(
    () =>
      samples.slice(-30).map((s) => ({
        time: formatTime(s.timestamp),
        latency: s.latencyMs,
      })),
    [samples]
  )
  if (data.length === 0) return null
  return (
    <div className="w-full h-[36px]">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <Line
            type="monotone"
            dataKey="latency"
            stroke={color}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
