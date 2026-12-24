import { useEffect } from 'react'
import { AudioLines, Headphones, Mic } from 'lucide-react'
import { hasVoice, type State } from '@robos/protocol'
import { Button } from '@robos/ui'
import { t } from './i18n'
import { useLive } from './store'
import { holdVoice, setVoice, useVoice } from './voice'

// Speech is far below full scale, so the bar follows the square root.
function Loudness({ value }: { value: number }) {
  return (
    <span className="loudness" aria-hidden="true">
      <i style={{ width: Math.min(100, Math.sqrt(value) * 130) + '%' }} />
    </span>
  )
}
// Listens to the robot's microphone and speaks through its speaker.
export function VoiceCard({ s }: { s: State }) {
  const viewer = useLive((x) => x.user.role === 'viewer')
  const { listen, talk, talker, mine, robot } = useVoice()
  useEffect(holdVoice, [])
  if (viewer) return null
  // Browsers give the microphone and audio worklets only to secure pages.
  const missing = !window.isSecureContext
    ? 'voiceNeedsHttps'
    : !s.robot.online
      ? 'robotOffline'
      : !hasVoice(s.robot.firmware)
        ? 'voiceNeedsFirmware'
        : null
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
