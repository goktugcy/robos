import { useState, useRef, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Clock, Pencil, Plus, Save, Trash2, Workflow } from 'lucide-react'
import { get, request } from '@robos/sdk'
import {
  action,
  automation,
  defaultRecording,
  modes,
  type Action,
  type Mode,
  type Rule,
  type RuleStatus,
} from '@robos/protocol'
import { Button } from '@robos/ui'
import { CaptureOptions } from './Library'
import { attempt, client } from './store'
import i18n, { t } from './i18n'
import { labelName, labelOf } from './labels'

function serverTime(value: number) {
  return [Math.floor(value / 60), value % 60].map((v) => String(v).padStart(2, '0')).join(':')
}

function condition(rule: Rule) {
  const { trigger, value } = rule
  if (trigger === 'time') return serverTime(value)
  if (trigger === 'interval') return value + ' ' + t('seconds')
  if (trigger === 'battery' || trigger === 'light') return '≤ ' + value + '%'
  if (trigger === 'distance') return '≤ ' + value + ' cm'
  return labelName(rule.label || '')
}

function Schedule({ status }: { status?: RuleStatus[string] }) {
  if (!status || !(status.due || status.next || status.last)) return null
  return (
    <div className="ruleSchedule">
      {(
        [
          ['ruleDue', status.due],
          ['ruleNext', status.next],
          ['ruleLast', status.last],
        ] as const
      ).map(([key, value]) =>
        value ? (
          <span key={key} className={key === 'ruleDue' ? 'amber' : ''}>
            <Clock size={14} />
            {t(key)}
            <time dateTime={new Date(value).toISOString()}>
              {new Date(value).toLocaleString(i18n.language, {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </time>
          </span>
        ) : null,
      )}
    </div>
  )
}

function Editor({
  rule,
  save,
  cancel,
  busy,
  limit,
}: {
  rule?: Rule
  save: (rule: Rule) => void
  cancel: () => void
  busy: boolean
  limit: boolean
}) {
  const { data: ai } = useQuery({ queryKey: ['/ai'], queryFn: () => get('/ai') })
  const worker = ai?.worker
  const [recording, setRecording] = useState(rule?.recording ?? defaultRecording)
  const [trigger, choose] = useState<Rule['trigger']>(rule?.trigger ?? 'battery')
  const [actions, select] = useState<Action[]>(rule?.actions ?? ['eco'])
  const original = rule?.trigger === trigger ? rule : undefined
  const sensor = trigger === 'distance' || trigger === 'battery' || trigger === 'light'
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const time = String(data.get('time')).split(':').map(Number)
    save({
      id: rule?.id ?? crypto.randomUUID(),
      trigger,
      label: trigger === 'object' ? labelOf(String(data.get('label'))) : undefined,
      recording: actions.includes('record') ? recording : undefined,
      actions,
      enabled: rule?.enabled ?? true,
      value: trigger === 'time' ? time[0] * 60 + time[1] : Number(data.get('value')),
      mode: (data.get('mode') as Mode) || undefined,
      cooldown: Number(data.get('cooldown')),
      delay: Number(data.get('delay')),
    })
  }
  return (
    <form className="panel form" onSubmit={submit}>
      <h2>
        {rule ? <Pencil /> : <Plus />}
        {t(rule ? 'ruleEdit' : 'ruleNew')}
      </h2>
      {rule && <p>{t('ruleReplace')}</p>}
      <label>
        {t('when')}
        <select value={trigger} onChange={(e) => choose(e.target.value as Rule['trigger'])}>
          {automation.shape.trigger.options
            .filter(
              (k) =>
                k === trigger ||
                k === rule?.trigger ||
                (k === 'object' || k === 'person' ? !!worker?.model : k !== 'motion' || !!worker),
            )
            .map((k) => (
              <option key={k} value={k}>
                {t(k)}
              </option>
            ))}
        </select>
      </label>
      {trigger === 'object' && (
        <label>
          {t('objectLabel')}
          <input
            name="label"
            defaultValue={original?.label && labelName(original.label)}
            list="objects"
            type="text"
            required
            maxLength={60}
            pattern="[^,]+"
          />
          <datalist id="objects">
            {worker?.labels.map((name) => (
              <option key={name} value={labelName(name)} />
            ))}
          </datalist>
        </label>
      )}
      {sensor && (
        <label key={trigger}>
          ≤ {trigger === 'distance' ? 'cm' : '%'}
          <input
            required
            name="value"
            type="number"
            defaultValue={original?.value ?? 20}
            min={0}
            max={trigger === 'distance' ? 500 : 100}
          />
        </label>
      )}
      {trigger === 'interval' && (
        <>
          <label>
            {t('intervalSeconds')}
            <input
              name="value"
              type="number"
              defaultValue={original?.value ?? 300}
              min={5}
              max={86400}
              required
            />
          </label>
          <p>{t('intervalHelp')}</p>
        </>
      )}
      {trigger === 'time' && (
        <label>
          {t('time')}
          <input
            name="time"
            type="time"
            required
            defaultValue={original ? serverTime(original.value) : ''}
          />
        </label>
      )}
      <select name="mode" aria-label={t('profile')} defaultValue={rule?.mode ?? ''}>
        <option value="">{t('any')}</option>
        {modes.map((m) => (
          <option key={m} value={m}>
            {t(m)}
          </option>
        ))}
      </select>
      <div className="powerFields">
        <label>
          {t('delay')}
          <input
            name="delay"
            type="number"
            defaultValue={rule?.delay ?? 0}
            min={0}
            max={3600}
            required
          />
        </label>
        <label>
          {t('cooldown')}
          <input
            name="cooldown"
            type="number"
            defaultValue={rule?.cooldown ?? 60}
            min={5}
            max={86400}
            required
          />
        </label>
      </div>
      <b>{t('then')}</b>
      <div className="ruleActions">
        {action.options.map((a) => (
          <label className="check" key={a}>
            <input
              type="checkbox"
              checked={actions.includes(a)}
              onChange={(e) =>
                select(e.target.checked ? [...actions, a] : actions.filter((n) => n !== a))
              }
            />
            {t(a)}
          </label>
        ))}
      </div>
      {actions.includes('record') && <CaptureOptions value={recording} change={setRecording} />}
      {(actions.length > 5 || limit) && (
        <p role="alert" className="amber">
          {t(limit ? 'ruleMax' : 'ruleLimit')}
        </p>
      )}
      <Button variant="primary" disabled={busy || limit || !actions.length || actions.length > 5}>
        {rule ? <Save size={16} /> : <Plus size={16} />}
        {t(rule ? 'save' : 'add')}
      </Button>
      {rule && (
        <Button type="button" disabled={busy} onClick={cancel}>
          {t('cancel')}
        </Button>
      )}
    </form>
  )
}
const path = '/automations'
const statusPath = '/automations/status'
export function Rules({ admin }: { admin: boolean }) {
  const { data: rows, isError } = useQuery({
    queryKey: [path],
    queryFn: () => get(path),
    refetchInterval: 10000,
  })
  const { data: status } = useQuery({
    queryKey: [statusPath],
    queryFn: () => get(statusPath),
    refetchInterval: rows?.some((r) => r.enabled) ? 2000 : false,
  })
  const [editing, edit] = useState('')
  const [pending, setPending] = useState<Rule[] | null>(null)
  const busy = !!pending
  const anchor = useRef<HTMLDivElement>(null)
  const selected = rows?.find((r) => r.id === editing)
  async function save(next: Rule[]) {
    if (busy) return
    setPending(next)
    try {
      const result = await attempt(request<Rule[]>(path, next))
      if (result) {
        await client.cancelQueries({ queryKey: [path] })
        client.setQueryData([path], result)
        edit('')
        await client.invalidateQueries({ queryKey: [statusPath] })
      }
    } finally {
      setPending(null)
    }
  }
  if (!rows) return <p role="status">{t(isError ? 'failed' : 'loading')}</p>
  return (
    <div className={admin ? 'dashboard ruleLayout' : ''}>
      <section className="panel form">
        <h2>
          <Workflow />
          {t('automations')} · {rows.length}
        </h2>
        {!rows.length ? <p>{t(admin ? 'ruleEmpty' : 'ruleEmptyViewer')}</p> : <p>{t('ruleLocal')}</p>}
        {rows.map((r) => (
          <section key={r.id} className="ruleRow">
            <div className="flex gap-2 justify-between items-center flex-wrap">
              <strong>
                {t(r.trigger)} {condition(r)}
              </strong>
              <small className="mono">#{r.id.slice(0, 8)}</small>
            </div>
            <div className="sky">
              {r.mode && t(r.mode) + ' '}→ {r.actions.map(t).join(' + ')}
            </div>
            <p>
              {t('delay')} {r.delay} · {t('cooldown')} {r.cooldown}
              {r.recording && (
                <>
                  {' '}
                  · {r.recording.seconds
                    ? r.recording.seconds + ' ' + t('seconds')
                    : t('untilStopped')}{' '}
                  · {t(r.recording.quality)}
                </>
              )}
            </p>
            {r.enabled && <Schedule status={status?.[r.id]} />}
            {admin ? (
              <div className="flex gap-3 items-center flex-wrap">
                <label className="check mr-auto">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={pending?.find((v) => v.id === r.id)?.enabled ?? r.enabled}
                    onChange={(e) =>
                      void save(rows.map((a) => (a === r ? { ...a, enabled: e.target.checked } : a)))
                    }
                  />
                  {t(
                    busy && pending?.find((v) => v.id === r.id)?.enabled !== r.enabled
                      ? 'savingRule'
                      : 'enabled',
                  )}
                </label>
                <Button
                  disabled={busy}
                  onClick={() => {
                    edit(r.id)
                    requestAnimationFrame(() => anchor.current?.querySelector('select')?.focus())
                  }}
                >
                  <Pencil size={15} />
                  {t('ruleEdit')}
                </Button>
                <Button
                  disabled={busy}
                  aria-label={t('delete')}
                  onClick={() => {
                    if (confirm(t('ruleDelete'))) void save(rows.filter((a) => a !== r))
                  }}
                >
                  <Trash2 size={15} />
                </Button>
              </div>
            ) : (
              <span>{t(r.enabled ? 'enabled' : 'disabled')}</span>
            )}
          </section>
        ))}
      </section>
      {admin && (
        <div className="min-w-0" ref={anchor}>
          <Editor
            key={selected?.id ?? 'new'}
            rule={selected}
            limit={!selected && rows.length >= 50}
            busy={busy}
            cancel={() => edit('')}
            save={(rule) =>
              void save(selected ? rows.map((r) => (r.id === selected.id ? rule : r)) : [...rows, rule])
            }
          />
        </div>
      )}
    </div>
  )
}
