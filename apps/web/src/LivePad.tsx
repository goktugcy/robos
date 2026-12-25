import { useEffect, useId, useState } from 'react'
import { samplePad, type Controller } from './gamepad'
import { t } from './i18n'

const baseLabels = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'View',
  'Menu',
  'LS',
  'RS',
  '↑',
  '↓',
  '←',
  '→',
  'Home',
]
const psLabels = [
  '×',
  '○',
  '□',
  '△',
  'L1',
  'R1',
  'L2',
  'R2',
  'Create',
  'Options',
  'L3',
  'R3',
  '↑',
  '↓',
  '←',
  '→',
  'PS',
]
export function buttonName(device: Controller | null, index: number) {
  const labels = device?.dualSense ? psLabels : baseLabels
  if (!device?.standard || !labels[index]) return 'B' + index
  return labels[index] + ' · B' + index
}
// The name printed on the button. Without a controller, those of a PS5 one.
export function buttonLabel(device: Controller | null, index: number) {
  if (device && !device.standard) return 'B' + index
  return (!device || device.dualSense ? psLabels : baseLabels)[index] ?? 'B' + index
}
type Inputs = { axes: number[]; buttons: number[]; touches: number[]; pressed: number[] }
function same(a: number[], b: number[]) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

// Sample only while the drawing is mounted. This view has no control lease and sends no commands.
function useInputs(device: Controller) {
  const [inputs, set] = useState<Inputs>({ axes: [], buttons: [], touches: [], pressed: [] })
  useEffect(() => {
    let frame = 0
    let last: Inputs = { axes: [], buttons: [], touches: [], pressed: [] }
    function sample() {
      frame = requestAnimationFrame(sample)
      const pad = samplePad()
      if (!pad || pad.index !== device.index || pad.id !== device.id) return
      const axes = pad.axes.map((v) => Math.round(v * 100) / 100)
      const buttons = pad.buttons.map((b) => b.value || (b.pressed ? 1 : 0))
      const touches = pad.buttons.flatMap((b, i) => (b.touched && !b.pressed ? [i] : []))
      const pressed = pad.buttons.flatMap((b, i) => (b.pressed ? [i] : []))
      if (
        same(last.axes, axes) &&
        same(last.buttons, buttons) &&
        same(last.touches, touches) &&
        same(last.pressed, pressed)
      )
        return
      last = { axes, buttons, touches, pressed }
      set(last)
    }
    sample()
    return () => cancelAnimationFrame(frame)
  }, [device])
  return inputs
}

function Drawing({ axes, buttons, labels, ps }: Inputs & { labels: string[]; ps: boolean }) {
  const id = useId()
  const shell = 'url(#' + id + '-shell)'
  const grip = 'url(#' + id + '-grip)'
  const on = (n: number) => !!buttons[n]
  function key(n: number) {
    return { 'data-pad-button': n, 'data-down': on(n), className: 'padKey' }
  }
  return (
    <svg className="padDrawing" viewBox="0 0 440 260" role="img" aria-label={t('padDrawing')}>
      <defs>
        <linearGradient id={id + '-shell'} x2="0" y2="1">
          <stop stopColor="#fbfdff" />
          <stop offset=".5" stopColor="#d3deeb" />
          <stop offset="1" stopColor="#8395ab" />
        </linearGradient>
        <linearGradient id={id + '-grip'} x2=".28" y2="1">
          <stop stopColor="#37495f" />
          <stop offset="1" stopColor="#111b28" />
        </linearGradient>
      </defs>
      {[0, 1].map((i) => (
        <g key={i} transform={'translate(' + (59 + 258 * i) + ' 0)'}>
          <g {...key(i + 6)}>
            <rect x="4" y="3" width="56" height="25" rx="10" fill={grip} stroke="#627991" />
            <rect x="9" y="22" width={46 * (buttons[i + 6] || 0)} height="3" rx="1.5" fill="#0c6285" />
            <text x="32" y="19">
              {labels[i + 6]}
            </text>
          </g>
          <g {...key(i + 4)}>
            <rect y="31" width="64" height="24" rx="9" fill={grip} stroke="#8292a7" />
            <text x="32" y="47">
              {labels[i + 4]}
            </text>
          </g>
        </g>
      ))}
      <path
        d="M58 59Q67 49 104 50L162 56H278L336 50Q373 49 382 59C411 96 438 221 416 246Q402 264 379 241L329 185Q317 175 302 187Q275 208 251 188L241 181H199L189 188Q165 208 138 187Q123 175 111 185L61 241Q38 264 24 246C2 221 29 96 58 59Z"
        fill={shell}
        stroke="#a8bdd0"
        strokeWidth="1.5"
      />
      <path
        d="M148 54L292 54Q283 100 304 134Q315 150 341 162Q363 173 391 246L340 198Q322 175 306 189Q276 215 248 192L239 186H201L192 192Q164 215 134 189Q118 175 100 198L49 246Q77 173 99 162Q125 150 136 134Q157 100 148 54"
        fill={grip}
      />
      <path
        d="M145 58Q149 106 137 125M295 58Q291 106 303 125"
        fill="none"
        stroke="var(--blue)"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <g {...(ps && buttons.length > 17 ? key(17) : {})}>
        <path
          d="M161 58H279Q289 58 287 70L279 107Q277 115 266 115H174Q163 115 161 107L153 70Q151 58 161 58Z"
          fill={shell}
          stroke="#8ba1b8"
        />
      </g>
      {[-2, -1, 0, 1, 2].map((n) => (
        <circle key={n} cx={220 + 7 * n} cy="125" r="1.6" fill="#78899e" />
      ))}
      {[0, 1].map((i) => (
        <g key={i} {...key(i + 8)} transform={'translate(' + (135 + 170 * i) + ' 70)'}>
          <rect x="-5" y="-10" width="10" height="20" rx="5" fill="#4a5a6d" stroke="#344356" />
          <path d="M-3 -3H3M-3 0H3M-3 3H3" stroke="currentColor" strokeWidth="1.2" />
        </g>
      ))}
      <g transform="translate(91 111)">
        {[12, 15, 13, 14].map((n, i) => (
          <g key={n} {...key(n)} transform={'rotate(' + 90 * i + ')'}>
            <path
              d="M-11 -34Q-11 -39 -6 -39H6Q11 -39 11 -34V-15L0 -4L-11 -15Z"
              fill="#46596e"
              stroke="#263748"
              strokeWidth="1.5"
            />
            <path
              d="M-5 -25L0 -31L5 -25"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
          </g>
        ))}
      </g>
      {[
        [349, 141],
        [379, 111],
        [319, 111],
        [349, 81],
      ].map(([x, y], n) => (
        <g key={n} {...key(n)} transform={'translate(' + x + ' ' + y + ')'}>
          <circle r="14.5" fill="#edf3fa" stroke="#7e92a6" strokeWidth="1.5" />
          {ps ? (
            <path
              fill="none"
              stroke="#384c62"
              strokeWidth="2.3"
              strokeLinejoin="round"
              strokeLinecap="round"
              d={
                ['M-5 -5L5 5M5 -5L-5 5', 'M0 -7A7 7 0 1 0 .01 -7', 'M-6 -6H6V6H-6Z', 'M0 -7L7 6H-7Z'][n]
              }
            />
          ) : (
            <text y="5" className="padLetter">
              {labels[n]}
            </text>
          )}
        </g>
      ))}
      <g {...key(16)}>
        <circle cx="220" cy="148" r="14" fill="#141e2b" stroke="#637388" />
        {ps ? (
          <text x="220" y="152">
            PS
          </text>
        ) : (
          <path
            d="M213 148L220 141L227 148V154H213Z"
            stroke="currentColor"
            fill="none"
            strokeWidth="2"
          />
        )}
      </g>
      <rect x="209" y="169" width="22" height="4" rx="2" fill="#65768c" />
      {[0, 1].map((i) => {
        const x = axes[i * 2] || 0,
          y = axes[i * 2 + 1] || 0
        const amount = 12 / Math.max(1, Math.hypot(x, y))
        return (
          <g key={i} transform={'translate(' + (162 + i * 116) + ' 161)'}>
            <circle r="34" fill="#0c121c" stroke="#435671" strokeWidth="2" />
            <circle
              r="31"
              fill="none"
              stroke={Math.hypot(x, y) > 0.09 ? 'var(--blue)' : '#202e3e'}
              strokeWidth="2"
            />
            <g {...key(i + 10)} transform={'translate(' + x * amount + ' ' + y * amount + ')'}>
              <circle r="21" fill={grip} stroke="#71839a" strokeWidth="2" />
              <circle
                r="16"
                fill="none"
                stroke="currentColor"
                strokeOpacity=".32"
                strokeDasharray="1 2"
                strokeWidth="2.5"
              />
              <text y="4">{labels[i + 10]}</text>
            </g>
          </g>
        )
      })}
    </svg>
  )
}

export default function LivePad({
  device,
  detailed = false,
}: {
  device: Controller
  detailed?: boolean
}) {
  const input = useInputs(device)
  const { axes, buttons } = input
  const labels = device.dualSense ? psLabels : baseLabels
  const describe = (i: number) => (device.standard && labels[i] ? labels[i] : 'B' + i)
  const pressed = input.pressed.map(describe)
  return (
    <div className="padLive">
      <Drawing {...input} ps={device.dualSense} labels={labels} />
      <div className="padValues">
        <div className="padTriggers">
          {[6, 7].map((n) => (
            <div key={n}>
              <span>
                {labels[n]} <b>{buttons[n] === undefined ? '—' : Math.round(buttons[n] * 100) + '%'}</b>
              </span>
              <div>
                <i style={{ transform: 'scaleX(' + (buttons[n] || 0) + ')' }} />
              </div>
            </div>
          ))}
        </div>
        <div className="padAxes mono">
          {axes.map((v, i) => (
            <span key={i}>
              {(device.standard && ['LX', 'LY', 'RX', 'RY'][i]) || 'A' + i} <b>{v.toFixed(2)}</b>
            </span>
          ))}
        </div>
        <div className="padPressed">
          <span>{t('padPressed')}</span>
          <strong>{pressed.length ? pressed.join(' + ') : '—'}</strong>
        </div>
        {!!input.touches.length && (
          <div className="padPressed">
            <span>{t('padTouched')}</span>
            <strong>{input.touches.map(describe).join(' + ')}</strong>
          </div>
        )}
        {!device.standard && <p>{t('padRaw')}</p>}
      </div>
      {detailed && !!buttons.length && (
        <details className="padMatrix">
          <summary>
            {t('padButtonValues')} <span>{buttons.length}</span>
          </summary>
          <dl>
            {buttons.map((v, i) => (
              <div
                key={i}
                className={
                  input.pressed.includes(i) ? 'pressed' : input.touches.includes(i) ? 'touched' : ''
                }
              >
                <dt>{buttonName(device, i)}</dt>
                <dd>{Math.round(v * 100)}%</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  )
}
