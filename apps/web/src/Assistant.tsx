import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Bot,
  Check,
  Cloud,
  Copy,
  Link2,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Unlink,
} from 'lucide-react'
import { Button } from '@robos/ui'
import { get, request } from '@robos/sdk'
import type { AiChoice, AiKind, AiStatus, ChatEntry, State } from '@robos/protocol'
import i18n, { t } from './i18n'
import { labelName } from './labels'
import { attempt, client } from './store'

const statusPath = '/ai/assistant',
  chatPath = '/ai/chat'
const names: Record<AiKind, string> = {
  hermes: 'Hermes Agent',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  llamacpp: 'llama.cpp',
  vllm: 'vLLM',
  openai: 'OpenAI API',
}
async function change(work: Promise<AiStatus>) {
  const status = await attempt(work)
  if (status) client.setQueryData([statusPath], status)
  else await client.invalidateQueries({ queryKey: [statusPath] })
}

// A tool's name and arguments as the server notes them, such as "move forward 20 ✗".
const words = ['forward', 'back', 'left', 'right', 'red', 'green', 'blue', 'off', 'eco', 'balanced']
function Step({ text }: { text: string }) {
  const failed = text.endsWith(' ✗')
  const [tool, ...values] = (failed ? text.slice(0, -2) : text).split(' ')
  // Reported by the server when the robot has finished something it went on with by itself.
  if (tool === 'ended') {
    const [task, meters, end] = values
    return (
      <p className="step">
        <Check size={14} /> {t('aiTaskEnd')}: {t('tool_' + (task === 'explore' ? task : 'go_to'))} ·{' '}
        {meters} m · {t('taskEnd_' + end)}
      </p>
    )
  }
  const target = tool === 'go_to' || tool === 'follow'
  const known = i18n.exists('tool_' + tool)
  return (
    <p className={'step' + (failed ? ' amber' : '')}>
      {failed ? '✗' : <Check size={14} />} {known ? t('tool_' + tool) : tool}{' '}
      {(target ? [labelName(values.join(' '))] : values)
        .map((v) =>
          v === 'true' ? t('toolStart') : v === 'false' ? t('toolFinish') : words.includes(v) ? t(v) : v,
        )
        .join(' ')}
      {tool === 'move' && ' cm'}
      {tool === 'turn' && '°'}
      {tool === 'explore' && values.length > 0 && ' ' + t('minutes')}
    </p>
  )
}
function Entry({ entry: { role, text } }: { entry: ChatEntry }) {
  if (role === 'step') return <Step text={text} />
  if (role === 'error') {
    const [reason, detail] = text.split(/\|([^]*)/)
    return (
      <p role="alert" className="amber">
        {t(reason)}
        {detail && ' · ' + detail}
      </p>
    )
  }
  return <p className={'say ' + role}>{text}</p>
}
function Conversation({ s, status }: { s: State; status: AiStatus }) {
  const { data } = useQuery({
    queryKey: [chatPath],
    queryFn: () => get(chatPath),
    refetchInterval: (query) => (query.state.data?.busy ? 700 : 5000),
  })
  const [text, set] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const { enabled, kind, model } = status.choice
  const count = data?.entries.length ?? 0
  useEffect(() => {
    // Only the conversation scrolls, not the page.
    const box = end.current?.parentElement
    if (box) box.scrollTop = box.scrollHeight
  }, [count, data?.busy])
  const refresh = () => client.invalidateQueries({ queryKey: [chatPath] })
  // The end of a task is noted in the conversation at a time of its own.
  const working = !!s.autopilot?.task
  useEffect(() => {
    if (!working) void client.invalidateQueries({ queryKey: [chatPath] })
  }, [working])
  async function ask(e: FormEvent) {
    e.preventDefault()
    const question = text.trim()
    if (!question || data?.busy) return
    const sent = await attempt(request(chatPath, { question, language: i18n.language }))
    if (sent) set('')
    await refresh()
  }
  return (
    <section className="panel form chat" aria-labelledby="chat">
      <div className="chatHead">
        <h2 id="chat">
          <Sparkles />
          {kind ? names[kind] : t('assistant')}
          {kind !== 'hermes' && model && <small className="mono">{model}</small>}
        </h2>
        {!!count && (
          <Button
            aria-label={t('chatClear')}
            title={t('chatClear')}
            onClick={() => void attempt(request(chatPath, undefined, 'DELETE').then(refresh))}
          >
            <Trash2 size={16} />
          </Button>
        )}
      </div>
      <div className="chatLog" role="log" aria-label={t('chat')} tabIndex={0}>
        {!count && <p>{t(enabled ? 'chatEmpty' : 'chatOff')}</p>}
        {data?.entries.map((entry) => (
          <Entry key={entry.id} entry={entry} />
        ))}
        {data?.busy && (
          <p className="step" role="status">
            <i className="thinking" /> {t('chatBusy')}
          </p>
        )}
        <div ref={end} />
      </div>
      <form className="chatAsk" onSubmit={(e) => void ask(e)}>
        <textarea
          aria-label={t('ask')}
          placeholder={t('ask')}
          rows={2}
          maxLength={2000}
          value={text}
          disabled={!enabled}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) void ask(e)
          }}
        />
        {data?.busy ? (
          <Button
            type="button"
            variant="danger"
            onClick={() => void attempt(request(chatPath + '/stop', {}).then(refresh))}
          >
            <Square size={16} />
            {t('chatStop')}
          </Button>
        ) : (
          <Button variant="primary" disabled={!enabled || !text.trim()}>
            <Send size={16} />
            {t('send')}
          </Button>
        )}
      </form>
      {enabled && !s.autopilot && <p>{t(s.lease ? 'aiDriveHere' : 'aiDriveHow')}</p>}
    </section>
  )
}
// Hermes and this server trade keys through a command that the user runs where Hermes runs.
function Hermes({ status }: { status: AiStatus }) {
  const [code, set] = useState(''),
    [copied, mark] = useState(false)
  const { address, hermes } = status
  useEffect(() => {
    if (hermes) set('')
  }, [hermes])
  const command = `curl -fsS ${address}/api/v1/ai/hermes/connect.sh | bash -s -- ${address} ${code}`
  async function begin() {
    mark(false)
    const answer = await attempt(request<{ code: string }>('/ai/hermes', {}))
    if (answer) set(answer.code)
  }
  async function copy() {
    await navigator.clipboard.writeText(command)
    mark(true)
  }
  return (
    <div className="form hermes">
      <h3>
        <Link2 size={16} />
        Hermes Agent
        <span className={hermes ? 'green' : 'muted'}>
          {t(hermes ? 'hermesConnected' : 'hermesApart')}
        </span>
      </h3>
      <p>{t(hermes ? 'hermesHelp' : 'hermesIntro')}</p>
      {code && (
        <>
          <p>{t('hermesRun')}</p>
          <code className="command">{command}</code>
          <Button onClick={() => void attempt(copy())}>
            <Copy size={16} />
            {t(copied ? 'copied' : 'copy')}
          </Button>
        </>
      )}
      <div className="robotActions">
        <Button variant={hermes || code ? 'secondary' : 'primary'} onClick={() => void begin()}>
          <Link2 size={16} />
          {t(hermes ? 'hermesAgain' : code ? 'hermesNewCode' : 'hermesConnect')}
        </Button>
        {hermes && (
          <Button
            onClick={() => {
              if (confirm(t('hermesRemoveConfirm')))
                void change(request<AiStatus>('/ai/hermes', undefined, 'DELETE'))
            }}
          >
            <Unlink size={16} />
            {t('hermesRemove')}
          </Button>
        )}
      </div>
    </div>
  )
}
function Setup({ status }: { status: AiStatus }) {
  const { choice, services } = status
  const [busy, wait] = useState(false)
  function save(next: Partial<AiChoice>) {
    const wanted = { ...choice, ...next }
    // Shown at once. The server's answer follows, or its last state after an error.
    client.setQueryData<AiStatus>([statusPath], { ...status, choice: wanted })
    void change(request<AiStatus>(statusPath, wanted, 'PUT'))
  }
  const options = services.flatMap((service) =>
    service.models.map((model) => ({
      ...model,
      kind: service.kind,
      locked: service.locked,
      id: service.kind === 'hermes' ? null : model.name,
    })),
  )
  const picked = (o: { kind: AiKind; id: string | null }) =>
    choice.kind === o.kind && choice.model === o.id
  const current = options.find(picked)
  return (
    <section className="panel form" aria-labelledby="assistants">
      <div className="chatHead">
        <h2 id="assistants">
          <Bot />
          {t('aiFound')}
        </h2>
        <Button
          disabled={busy}
          onClick={() => {
            wait(true)
            void change(request<AiStatus>(statusPath + '/search', {})).finally(() => wait(false))
          }}
        >
          <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
          {t('aiSearch')}
        </Button>
      </div>
      {!services.length && <p>{t('aiNone')}</p>}
      {!!options.length && (
        <div className="aiModels" role="radiogroup" aria-labelledby="assistants">
          {options.map((o) => (
            <label key={o.kind + o.name} className="check">
              <input
                type="radio"
                name="assistant"
                checked={picked(o)}
                disabled={o.locked}
                onChange={() => save({ kind: o.kind, model: o.id })}
              />
              <span>
                <b>{o.kind === 'hermes' ? names.hermes : o.name}</b>
                <small>
                  {o.kind !== 'hermes' && names[o.kind]}
                  {o.kind === 'hermes' && t(o.locked ? 'hermesLocked' : 'hermesModel')}
                  {o.kind === 'openai' && ' · ' + t('aiForwards')}
                  {o.tools === false && ' · ' + t('aiNoTools')}
                </small>
              </span>
              {o.cloud && (
                <span className="origin">
                  <Cloud />
                  {t('aiCloud')}
                </span>
              )}
            </label>
          ))}
        </div>
      )}
      {services
        .filter(({ models }) => !models.length)
        .map(({ kind }) => (
          <p key={kind} role="status">
            {names[kind]}: {t('aiNoModels')}
          </p>
        ))}
      {choice.kind && !current && (
        <p className="amber" role="status">
          {t('aiGone')} {names[choice.kind]} {choice.model}
        </p>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={choice.enabled}
          disabled={!choice.kind}
          onChange={(e) => save({ enabled: e.target.checked })}
        />
        {t('aiEnabled')}
      </label>
      <p>{t('aiCan')}</p>
      <label className="check">
        <input
          type="checkbox"
          checked={choice.pictures}
          onChange={(e) => save({ pictures: e.target.checked })}
        />
        {t('aiPictures')}
      </label>
      <p>{t('aiPicturesHelp')}</p>
      <Hermes status={status} />
    </section>
  )
}
// The conversation with the assistant beside its choice. Administrators only: the assistant can
// do most of what they can.
export function AssistantPanels({ s }: { s: State }) {
  const { data } = useQuery({
    queryKey: [statusPath],
    queryFn: () => get(statusPath),
    refetchInterval: 5000,
  })
  if (!data) return null
  return (
    <div className="assistantLayout">
      <Conversation s={s} status={data} />
      <Setup status={data} />
    </div>
  )
}
