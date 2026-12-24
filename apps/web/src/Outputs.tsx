import { useState, type ReactNode } from 'react'
import { Lightbulb, Monitor, Volume2 } from 'lucide-react'
import {
  lineLights,
  robotSounds,
  screens,
  sensorView,
  soundFrom,
  type LineLight,
  type RobotSound,
  type State,
  type User,
} from '@robos/protocol'
import { screenLines } from '@robos/shared'
import { request } from '@robos/sdk'
import { Button } from '@robos/ui'
import { NumberBox } from './Fields'
import { Range } from './Range'
import { t } from './i18n'
import { attempt, configure, usable } from './store'

type CardProps = { s: State; admin: boolean }
function Card({
  id,
  title,
  icon,
  off,
  s,
  admin,
  children,
}: CardProps & { id: string; title: string; icon: ReactNode; off: boolean; children: ReactNode }) {
  return (
    <fieldset
      className="panel form"
      disabled={!admin || off || !usable(s)}
      aria-labelledby={'output-' + id}
    >
      <h2 id={'output-' + id}>
        {icon}
        {title}
      </h2>
      {off && <p className="amber">{t('powerBlocked')}</p>}
      {children}
    </fieldset>
  )
}
function Leds(props: CardProps) {
  const { s } = props
  const [color, setColor] = useState(s.lights)
  return (
    <Card {...props} id="leds" title={t('lights')} icon={<Lightbulb />} off={!s.power.lighting}>
      <p>{t('lightsHelp')}</p>
      <div className="flex gap-4 py-4 justify-center" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <div key={n} className="led" style={{ background: color, boxShadow: '0 0 15px ' + color }} />
        ))}
      </div>
      <label>
        {t('color')} · {color}
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
      </label>
      <div className="robotActions">
        <Button
          variant="primary"
          disabled={color === s.lights}
          onClick={() => void configure({ lights: color })}
        >
          {t('save')}
        </Button>
        <Button
          onClick={() => {
            setColor('#000000')
            void configure({ lights: '#000000' })
          }}
        >
          {t('lightsOff')}
        </Button>
      </div>
    </Card>
  )
}
// The quad RGB sensor's fill light under the mBot2 has red, green and blue LEDs.
const lineSwatch: Record<LineLight, string> = {
  off: '#273444',
  red: '#ef4444',
  green: '#22c55e',
  blue: '#3b82f6',
}
function RobotLights(props: CardProps) {
  const { s } = props
  const [eyes, setEyes] = useState(s.eyeLight),
    [line, setLine] = useState(s.lineLight)
  return (
    <Card {...props} id="robot" title={t('robotLights')} icon={<Lightbulb />} off={!s.power.lighting}>
      <p>{t('robotLightsHelp')}</p>
      <div className="robotLights" aria-hidden="true">
        <span className="robotEyes">
          {[0, 1].map((i) => (
            <i key={i} style={{ opacity: 0.12 + (0.88 * eyes) / 100 }} />
          ))}
        </span>
        <span
          className="underglow"
          style={{
            background: lineSwatch[line],
            boxShadow: line === 'off' ? 'none' : '0 0 16px ' + lineSwatch[line],
          }}
        />
      </div>
      <Range label={t('eyeLight')} value={eyes} update={setEyes} />
      <div role="radiogroup" aria-label={t('lineLight')} className="swatches">
        <span>{t('lineLight')}</span>
        {lineLights.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={line === c}
            onClick={() => setLine(c)}
          >
            <i style={{ background: lineSwatch[c] }} />
            {t('line' + c[0]!.toUpperCase() + c.slice(1))}
          </button>
        ))}
      </div>
      <div className="robotActions">
        <Button
          variant="primary"
          disabled={eyes === s.eyeLight && line === s.lineLight}
          onClick={() => void configure({ eyeLight: eyes, lineLight: line })}
        >
          {t('save')}
        </Button>
      </div>
    </Card>
  )
}
function browserTone(volume: number) {
  const audio = new AudioContext(),
    tone = audio.createOscillator(),
    gain = audio.createGain()
  gain.gain.value = volume / 800
  tone.connect(gain)
  gain.connect(audio.destination)
  tone.start()
  tone.stop(audio.currentTime + 0.24)
  tone.onended = () => void audio.close()
}
// A paired mBot2 plays on the CyberPi's speaker, from robot program version 23, once the
// wheels stand still. The simulator plays a test tone in the browser.
function Speaker(props: CardProps) {
  const { s } = props
  const [sound, setSound] = useState<(typeof robotSounds)[number]>('hello')
  const running = Number(/^robot(\d+)-/.exec(s.robot.firmware ?? '')?.[1] ?? 0)
  const ready = s.robot.online && running >= soundFrom && !!s.volume
  const help = !s.robot.online
    ? 'robotOffline'
    : running < soundFrom
      ? 'soundNeedsProgram'
      : s.volume
        ? 'robotSpeakerHelp'
        : 'muted'
  const play = (body: RobotSound) => void attempt(request('/robot/sound', body))
  return (
    <Card {...props} id="speaker" title={t('speaker')} icon={<Volume2 />} off={!s.power.sound}>
      <NumberBox
        label="volume"
        min={0}
        max={100}
        unit="%"
        value={s.volume}
        save={(volume) => void configure({ volume })}
      />
      {s.robot.paired ? (
        <>
          <label>
            {t('robotSound')}
            <select
              value={sound}
              onChange={(e) => setSound(e.target.value as (typeof robotSounds)[number])}
            >
              {robotSounds.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="robotActions">
            <Button variant="primary" disabled={!ready} onClick={() => play({ sound })}>
              <Volume2 size={16} />
              {t('playOnRobot')}
            </Button>
            <Button disabled={!ready} onClick={() => play({ tone: 880 })}>
              {t('toneOnRobot')}
            </Button>
          </div>
          <p>{t(help)}</p>
        </>
      ) : (
        <div className="robotActions">
          <Button disabled={!s.volume} onClick={() => browserTone(s.volume)}>
            {t('tone')}
          </Button>
        </div>
      )}
    </Card>
  )
}
function Screen(props: CardProps) {
  const { s } = props
  const [text, setText] = useState(s.display),
    [screen, setScreen] = useState(s.screen)
  return (
    <Card {...props} id="screen" title={t('robotScreen')} icon={<Monitor />} off={!s.power.brightness}>
      <p>{t('screenHelp')}</p>
      <div className="screen" style={{ filter: 'brightness(' + s.power.brightness + '%)' }}>
        <div>
          {screenLines(screen, text, { battery: sensorView(s).battery, mode: s.mode }).map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      </div>
      <div role="radiogroup" aria-label={t('screenShows')} className="swatches">
        <span>{t('screenShows')}</span>
        {screens.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={screen === m}
            onClick={() => setScreen(m)}
          >
            {t('screen' + m[0].toUpperCase() + m.slice(1))}
          </button>
        ))}
      </div>
      {screen === 'text' && (
        <label>
          {t('text')}
          <input value={text} maxLength={80} onChange={(e) => setText(e.target.value)} />
        </label>
      )}
      <div className="robotActions">
        <Button
          variant="primary"
          disabled={screen === s.screen && text === s.display}
          onClick={() => void configure({ screen, display: text })}
        >
          {t('save')}
        </Button>
      </div>
    </Card>
  )
}
export function Outputs({ s, user }: { s: State; user: User }) {
  const props = { s, admin: user.role === 'admin' }
  return (
    <div className="cards">
      <Leds {...props} />
      <RobotLights {...props} />
      <Speaker {...props} />
      <Screen {...props} />
    </div>
  )
}
