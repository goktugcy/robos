import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Eye, History, Save, Scan, Trash2 } from 'lucide-react'
import { Button } from '@robos/ui'
import { get, request, type Endpoints } from '@robos/sdk'
import {
  visionRates,
  visionSettings,
  type State,
  type VisionSettings,
  type VisionWorker,
  type WideModel,
} from '@robos/protocol'
import i18n, { t } from './i18n'
import { attempt, client } from './store'
import { labelName, labelOf } from './labels'
const path = '/ai/vision/history'

function Settings({
  settings,
  enabled,
  models,
}: {
  settings: VisionSettings
  enabled: boolean
  models: VisionWorker['models']
}) {
  const [busy, wait] = useState(false),
    [error, setError] = useState(false),
    [saved, mark] = useState(false)
  async function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const classes = [...new Set(String(data.get('classes')).split(',').map(labelOf).filter(Boolean))]
    const next = visionSettings.safeParse({
      model: data.get('model') ?? settings.model,
      classes,
      confidence: Number(data.get('confidence')) / 100,
      fps: Number(data.get('fps')),
    })
    setError(!next.success)
    if (!next.success) return
    wait(true)
    const result = await attempt(
      request<{ ok: true }>('/ai/vision', { settings: next.data, enabled: data.has('enabled') }),
    )
    if (result) {
      mark(true)
      await client.invalidateQueries({ queryKey: ['/ai'] })
    }
    wait(false)
  }
  return (
    <form
      className="form visionSettings"
      onSubmit={apply}
      onChange={() => {
        mark(false)
        setError(false)
      }}
    >
      <label className="check">
        <input name="enabled" type="checkbox" defaultChecked={enabled} />
        {t('vision')}
      </label>
      <div className="powerFields">
        {!!models.length && (
          <label>
            {t('visionModel')}
            <select name="model" defaultValue={settings.model}>
              {models.map((m) => (
                <option key={m} value={m}>
                  {t('model_' + m)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t('analysisRate')}
          <select name="fps" defaultValue={settings.fps}>
            {visionRates.map((n) => (
              <option key={n} value={n}>
                {n} FPS
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('confidence')} (%)
          <input
            name="confidence"
            type="number"
            defaultValue={Number((settings.confidence * 100).toFixed(2))}
            min={10}
            max={100}
            step="0.01"
            required
          />
        </label>
      </div>
      <label>
        {t('classFilter')}
        <input
          name="classes"
          type="text"
          maxLength={1984}
          defaultValue={settings.classes.map(labelName).join(', ')}
          placeholder={t('allClasses')}
        />
      </label>
      <p>{t('filterHelp')}</p>
      {!!models.length && <p>{t('visionModelHelp')}</p>}
      {error && (
        <p role="alert" className="amber">
          {t('invalidClasses')}
        </p>
      )}
      <Button variant="primary" disabled={busy}>
        <Save size={16} />
        {t(saved ? 'savedVision' : 'saveVision')}
      </Button>
    </form>
  )
}
// The model that RobOS may not ship: downloaded only after its terms are accepted.
function Wide({ wide }: { wide: WideModel }) {
  const [accepted, accept] = useState(false),
    [busy, wait] = useState(false)
  async function send(method: 'POST' | 'DELETE') {
    wait(true)
    await attempt(request('/ai/vision/wide', method === 'POST' ? { accept: true } : undefined, method))
    await client.invalidateQueries({ queryKey: ['/ai'] })
    wait(false)
  }
  return (
    <details className="wideModel">
      <summary>
        {t('wideModel')}
        {wide.percent !== null && ` · ${wide.percent}%`}
      </summary>
      <p>{t('wideHelp')}</p>
      {wide.state === 'ready' ? (
        <>
          <p>{t('wideChoose')}</p>
          <Button type="button" disabled={busy} onClick={() => void send('DELETE')}>
            <Trash2 size={16} />
            {t('wideRemove')}
          </Button>
        </>
      ) : wide.state === 'loading' ? (
        <label>
          {t('wideLoading')}
          <progress max={100} value={wide.percent ?? 0} />
        </label>
      ) : (
        <>
          <p>{t('wideTerms')}</p>
          <p>
            {t('wideSource')}:{' '}
            <a href="https://github.com/Peterande/D-FINE" target="_blank" rel="noreferrer">
              D-FINE
            </a>
            {' · '}
            <a href="https://www.objects365.org/download.html" target="_blank" rel="noreferrer">
              Objects365
            </a>
          </p>
          {wide.state === 'failed' && (
            <p role="alert" className="amber">
              {t('wideFailed')}
            </p>
          )}
          <label className="check">
            <input type="checkbox" checked={accepted} onChange={(e) => accept(e.target.checked)} />
            {t('wideAccept')}
          </label>
          <Button type="button" disabled={!accepted || busy} onClick={() => void send('POST')}>
            <Download size={16} />
            {t('wideGet')}
          </Button>
        </>
      )}
    </details>
  )
}
export function VisionPanel({ s, admin, ai }: { s: State; admin: boolean; ai?: Endpoints['/ai'] }) {
  const { data, isError } = useQuery({
    queryKey: [path],
    queryFn: () => get(path),
    refetchInterval: ai?.vision && ai.analyze ? 5000 : false,
  })
  const [filter, choose] = useState(''),
    [limit, show] = useState(8)
  // The wide one can be chosen once the server has it.
  const models = (ai?.worker?.models ?? []).filter((m) => m !== 'wide' || ai?.wide.state === 'ready')
  const options = [...new Set(data?.map((event) => event.label ?? '')?.filter(Boolean))]
  const matches = (data || []).filter(
    (event) =>
      !filter || (filter === '@motion' ? event.kind === 'motion' : 'label:' + event.label === filter),
  )
  async function clear() {
    if (!confirm(t('clearDetectionConfirm'))) return
    await request(path, undefined, 'DELETE')
    choose('')
    await client.invalidateQueries({ queryKey: [path] })
  }
  return (
    <div className="visionLayout">
      <section className="panel form">
        <h2>
          <Scan />
          {t('vision')}
        </h2>
        {!ai?.vision ? (
          <p>{t('visionHelp')}</p>
        ) : (
          <>
            {!ai.worker && (
              <p role="status" className="amber">
                {t('visionStopped')}
              </p>
            )}
            {!s.power.vision && <p className="amber">{t('powerBlocked')}</p>}
            {admin ? (
              <Settings
                key={JSON.stringify([ai.settings, ai.analyze, models, i18n.language])}
                models={models}
                settings={ai.settings}
                enabled={ai.analyze}
              />
            ) : (
              <p>{t(ai.analyze ? 'enabled' : 'disabled')}</p>
            )}
            {admin && ai.worker?.models.includes('wide') && <Wide wide={ai.wide} />}
            {ai.analyze && ai.worker && s.power.vision && !s.vision && <p>{t('waitingAnalysis')}</p>}
            {s.vision && (
              <div className="visionObjects">
                <h3>
                  <Eye size={16} />
                  {t('current')} · {s.vision.objects.length}
                  <span className="mono">
                    {Math.round(s.vision.ms)} ms{ai.worker?.model && ' · ' + ai.worker.model}
                  </span>
                </h3>
                {s.vision.objects.map((box) => (
                  <div key={box.trackId}>
                    <b>{labelName(box.label)}</b>
                    <span className="mono">#{box.trackId.slice(0, 6)}</span>
                    <span>{Math.round(100 * box.score)}%</span>
                  </div>
                ))}
                {!s.vision.model && <p>{t('motionOnly')}</p>}
              </div>
            )}
            {!!ai.worker?.labels.length && (
              <details>
                <summary>
                  {t('knownObjects')} · {ai.worker.labels.length}
                </summary>
                <p>{ai.worker.labels.map(labelName).join(', ')}</p>
              </details>
            )}
          </>
        )}
      </section>
      <section className="panel form">
        <div className="flex items-center gap-3 justify-between flex-wrap">
          <h2>
            <History />
            {t('detectionHistory')} · {matches.length}
          </h2>
          {admin && !!data?.length && (
            <Button
              aria-label={t('clearHistory')}
              title={t('clearHistory')}
              onClick={() => void attempt(clear())}
            >
              <Trash2 size={16} />
            </Button>
          )}
        </div>
        <p>{t('trackingHelp')}</p>
        {data?.length || filter ? (
          <select
            aria-label={t('clipEvent')}
            value={filter}
            onChange={(e) => {
              choose(e.target.value)
              show(8)
            }}
          >
            <option value="">{t('allEvents')}</option>
            <option value="@motion">{t('motion')}</option>
            {options.map((v) => (
              <option key={v} value={'label:' + v}>
                {labelName(v)}
              </option>
            ))}
          </select>
        ) : null}
        {isError ? (
          <p role="alert">{t('failed')}</p>
        ) : data && !matches.length ? (
          <p>{t('noDetections')}</p>
        ) : null}
        <div className="visionEvents">
          {matches.slice(0, limit).map((event) => (
            <div key={event.id}>
              <span>
                <strong>{event.label ? labelName(event.label) : t('motion')}</strong>
                {event.label && <small className="mono">#{event.id.slice(0, 6)}</small>}
              </span>
              <span>
                {event.score !== null && <b className="sky">{Math.round(100 * event.score)}%</b>}
                <time>
                  {new Date(event.time).toLocaleString(i18n.language, {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </time>
              </span>
            </div>
          ))}
        </div>
        {matches.length > limit && <Button onClick={() => show(limit + 20)}>{t('showMore')}</Button>}
      </section>
    </div>
  )
}
