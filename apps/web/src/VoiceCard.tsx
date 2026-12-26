import { useEffect } from 'react'
import { AudioLines, Ear, EarOff, Headphones, Mic, MicOff } from 'lucide-react'
import type { State } from '@robos/protocol'
import { Button } from '@robos/ui'
import { t } from './i18n'
import { useLive } from './store'
import { holdVoice, setVoice, toggleVoice, useVoice, voiceMissing } from './voice'

// Speech is far below full scale, so the bar follows the square root.
function Loudness({ value }: { value: number }) {
  return (
    <span className="loudness" aria-hidden="true">
      <i style={{ width: Math.min(100, Math.sqrt(value) * 130) + '%' }} />
    </span>
  )
}
// The two microphones beside the driving controls, each switched on and off with one tap. Sound
// stays on from page to page while these are shown.
export function VoiceToggles() {
  const viewer = useLive((x) => x.user.role === 'viewer')
  // Whether sound is possible depends on the robot and the settings.
  useLive((x) => x.state)
  const voice = useVoice()
  useEffect(holdVoice, [])
  if (viewer) return null
  return (
    <div className="voiceToggles" role="group" aria-label={t('voice')}>
      {(['talk', 'listen'] as const).map((which) => {
        const on = voice[which]
        const Icon = which === 'talk' ? (on ? Mic : MicOff) : on ? Ear : EarOff
        const why = on ? null : voiceMissing(which)
        return (
          <Button
            key={which}
            variant={on ? 'primary' : 'secondary'}
            aria-pressed={on}
            disabled={!!why}
            title={why ? t(why) + (why === 'voiceBusy' ? ' ' + voice.talker : '') : undefined}
            onClick={() => void toggleVoice(which)}
          >
            <Icon size={16} />
            {t(which === 'talk' ? 'myMicrophone' : 'robotMicrophone')}
          </Button>
        )
      })}
    </div>
  )
}
// Listens to the robot's microphone and speaks through its speaker.
export function VoiceCard({ s }: { s: State }) {
  const viewer = useLive((x) => x.user.role === 'viewer')
  const { listen, talk, talker, mine, robot } = useVoice()
  useEffect(holdVoice, [])
  if (viewer) return null
  const missing = voiceMissing('listen')
  const muted = !s.volume || !s.power.sound
  const help = missing ?? (muted ? (s.power.sound ? 'voiceMuted' : 'voicePower') : 'voiceHelp')
  return (
    <section className="panel form voice" aria-labelledby="voice">
      <h2 id="voice">
        <AudioLines />
        {t('voice')}
      </h2>
      <div className="voiceSwitches">
        <Button
          variant={listen ? 'primary' : 'secondary'}
          aria-pressed={listen}
          disabled={!!missing && !listen}
          onClick={() => setVoice({ listen: !listen })}
        >
          <Headphones size={16} />
          {t('listenRobot')}
        </Button>
        <Loudness value={listen ? robot : 0} />
        <Button
          variant={talk ? 'primary' : 'secondary'}
          aria-pressed={talk}
          disabled={(!!missing || muted || !!talker) && !talk}
          onClick={() => setVoice({ talk: !talk })}
        >
          <Mic size={16} />
          {t('myMicrophone')}
        </Button>
        <Loudness value={talk ? mine : 0} />
      </div>
      {talker && (
        <p className="amber" role="status">
          {t('voiceBusy')} {talker}
        </p>
      )}
      <p>{t(help)}</p>
    </section>
  )
}
