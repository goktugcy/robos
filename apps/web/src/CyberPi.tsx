/// <reference types="vite/client" />
import { useState } from 'react'
import { Check, Copy, Download } from 'lucide-react'
import { Button } from '@robos/ui'
import type { Measurements, PairedDevice, SensorPoint } from '@robos/protocol'
import script from '../../../firmware/cyberpi/sensors.py?raw'
import { t } from './i18n'
import { download } from './store'

export function CyberPiSetup() {
  const [copied, setCopied] = useState(false)
  function save() {
    download('data:text/plain;charset=utf-8,' + encodeURIComponent(script), 'sensors.py')
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(script)
      setCopied(true)
    } catch {
      save()
    }
  }
  return (
    <div className="cyberSetup">
      <p>{t('bridgeHelp')}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {t(copied ? 'copied' : 'copyProgram')}
        </Button>
        <Button onClick={save}>
          <Download size={16} /> sensors.py
        </Button>
      </div>
      <p>{t('cyberCheck')}</p>
      <code>uv run firmware/cyberpi/bridge.py</code>
    </div>
  )
}

const trends = ['distance', 'light', 'loudness'] as const

function Trend({
  history,
  name,
  now,
}: {
  history: SensorPoint[]
  name: (typeof trends)[number]
  now: number
}) {
  const max = name === 'distance' ? 300 : 100
  const end = Math.floor(now / 1000) * 1000
  let previous = 0
  const path = history
    .map((point) => {
      const value = point[name]
      if (typeof value !== 'number') return ''
      const x = 59 - (end - point.time) / 1000
      const y = 30 - (value / max) * 28
      const join = point.time === previous + 1000
      previous = point.time
      return (join ? 'L' : 'M') + x + ' ' + y + 'h0.01'
    })
    .join(' ')
  return (
    <svg viewBox="-1 0 61 32" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 16H59" stroke="var(--line)" vectorEffect="non-scaling-stroke" />
      <path
        d={path}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        fill="none"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

const groups = {
  line: [['L2', 'L1', 'R1', 'R2'], ''],
  inputs: [['A', 'B', '↑', '↓', '←', '→', '●'], ''],
  orientation: [['pitch', 'roll', 'yaw'], '°'],
  acceleration: [['X', 'Y', 'Z'], 'm/s²'],
  gyro: [['X', 'Y', 'Z'], '°/s'],
  encoderAngles: [['EM1', 'EM2'], '°'],
  encoderSpeeds: [['EM1', 'EM2'], 'RPM'],
} as const

export function Reading({ name, readings }: { name: keyof Measurements; readings: Measurements }) {
  const value = readings[name]
  if (name in groups) {
    const [labels, unit] = groups[name as keyof typeof groups]
    return (
      <div className="cyberGroup">
        <div>
          {t(name)} {unit}
        </div>
        <div className="cyberChannels">
          {labels.map((label, index) => {
            const n = Array.isArray(value) ? value[index] : undefined
            return (
              <span key={label} data-on={n === true} className="mono">
                {name === 'orientation' ? t(label) : label}
                {typeof n === 'boolean' ? (
                  <span className="sr-only">{t(n ? 'sensorActive' : 'sensorInactive')}</span>
                ) : (
                  <b>{n ?? '—'}</b>
                )}
              </span>
            )
          })}
        </div>
      </div>
    )
  }
  const unit = name === 'distance' ? ' cm' : name === 'signal' ? ' dBm' : '%'
  return (
    <div>
      {t(name)}
      <span className="mono">
        {value === undefined ? '—' : value === 'outOfRange' ? t(value) : value + unit}
      </span>
    </div>
  )
}

export function CyberPiMonitor({ device, now }: { device: PairedDevice; now: number }) {
  const { readings, monitor, capabilities } = device
  const plots = trends.filter((k) => capabilities.includes(k))
  const count = Object.keys(readings).length
  return (
    <div className="cyberMonitor">
      <div className="flex justify-between gap-2 flex-wrap">
        <span>
          {t('sensorGroups')}{' '}
          <b>
            {count} / {capabilities.length}
          </b>
        </span>
        <span>
          {t('receivedRate')} <b>{monitor?.hz ?? '—'} Hz</b>
        </span>
      </div>
      {plots.length > 0 && (
        <>
          <div className="cyberPlots">
            {plots.map((name) => (
              <div key={name}>
                <Reading name={name} readings={readings} />
                <Trend name={name} history={monitor?.history ?? []} now={now} />
              </div>
            ))}
          </div>
          <small>{t('cyberTrend')}</small>
        </>
      )}
    </div>
  )
}
