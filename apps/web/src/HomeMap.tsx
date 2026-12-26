import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Footprints, MapPin, Pencil, Play, Square, Trash2 } from 'lucide-react'
import { Button } from '@robos/ui'
import { get, request } from '@robos/sdk'
import type { HomeMap, State } from '@robos/protocol'
import { t } from './i18n'
import { labelName } from './labels'
import { attempt, client } from './store'

const path = '/map'
async function change(work: Promise<HomeMap>) {
  const map = await attempt(work)
  if (map) client.setQueryData([path], map)
  else await client.invalidateQueries({ queryKey: [path] })
  return !!map
}

// The squares are painted, one point each, and enlarged. Everything with a name lies above them.
function Drawing({ map }: { map: HomeMap }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { area, pose, places, things } = map
  useEffect(() => {
    const paint = canvas.current?.getContext('2d')
    if (!area || !paint) return
    area.rows.forEach((row, y) =>
      [...row].forEach((square, x) => {
        paint.fillStyle = square === '#' ? '#28d1ef' : '#26303d'
        if (square === '.') paint.clearRect(x, y, 1, 1)
        else paint.fillRect(x, y, 1, 1)
      }),
    )
  }, [area])
  if (!area) return null
  const wide = area.rows[0].length,
    high = area.rows.length
  const at = ({ x, y }: { x: number; y: number }) => ({
    left: ((x - area.x) / area.size / wide) * 100 + '%',
    top: ((y - area.y) / area.size / high) * 100 + '%',
  })
  return (
    <div className="mapFrame">
      <div
        className="mapArea"
        style={{ aspectRatio: wide + '/' + high, maxWidth: `min(100%, ${(62 * wide) / high}vh)` }}
        role="img"
        aria-label={[t('map'), ...places.map((p) => p.name)].join(', ')}
      >
        <canvas ref={canvas} width={wide} height={high} />
        {things.map((thing, i) => (
          <small key={i} className="mapThing" style={at(thing)}>
            {labelName(thing.label)}
          </small>
        ))}
        {places.map((place) => (
          <b key={place.id} className="mapPlace" style={at(place)}>
            {place.name}
          </b>
        ))}
        {pose && (
          <svg
            className="mapRobot"
            viewBox="-10 -10 20 20"
            style={{ ...at(pose), transform: `translate(-50%, -50%) rotate(${pose.heading}deg)` }}
          >
            <path d="M9 0 -7 7 -3 0 -7 -7Z" />
          </svg>
        )}
      </div>
    </div>
  )
}
export function HomeMapPage({ s, admin, driver }: { s: State; admin: boolean; driver: boolean }) {
  const { data: map } = useQuery({
    queryKey: [path],
    queryFn: () => get(path),
    refetchInterval: (query) => (query.state.data?.recording ? 1000 : 2000),
  })
  const [name, set] = useState('')
  if (!map) return null
  const { recording, lost, spots, places } = map
  async function add(e: FormEvent) {
    e.preventDefault()
    if (await change(request<HomeMap>(path + '/places', { name: name.trim() }))) set('')
  }
  function rename(id: number, old: string) {
    const next = prompt(t('mapRename'), old)?.trim()
    if (next && next !== old)
      void change(request<HomeMap>(path + '/places/' + id, { name: next }, 'PUT'))
  }
  return (
    <div className="mapLayout">
      <section className="panel form" aria-labelledby="homeMap">
        <h2 id="homeMap">
          <MapPin />
          {t('map')}
          {recording && <span className="green">{t('mapRecording')}</span>}
        </h2>
        {map.area ? <Drawing map={map} /> : <p>{t('mapEmpty')}</p>}
        {spots > 0 && lost && (
          <p className="amber" role="status">
            {t('mapSearching')}
          </p>
        )}
        {recording && !map.sees && spots > 0 && (
          <p className="amber" role="status">
            {t('mapBlind')}
          </p>
        )}
        {map.full && <p className="amber">{t('mapFull')}</p>}
        {spots > 0 && (
          <p className="mono">
            {t('mapSpots')}: {spots} · {t('mapRecognised')}: {map.recognised}
          </p>
        )}
      </section>
      <section className="panel form" aria-labelledby="mapMaking">
        <h2 id="mapMaking">
          <Footprints />
          {t('mapMaking')}
        </h2>
        <p>{t('mapHow')}</p>
        {driver && (
          <div className="robotActions">
            <Button
              variant={recording ? 'secondary' : 'primary'}
              disabled={!recording && (map.full || !s.robot.online)}
              onClick={() => void change(request<HomeMap>(path + '/record', { on: !recording }))}
            >
              {recording ? <Square size={16} /> : <Play size={16} />}
              {t(recording ? 'mapStop' : spots ? 'mapGoOn' : 'mapStart')}
            </Button>
            {recording && (
              <Button
                disabled={!s.autopilot || !!s.autopilot.task}
                onClick={() => void change(request<HomeMap>(path + '/roam', {}))}
              >
                <Footprints size={16} />
                {t('mapRoam')}
              </Button>
            )}
          </div>
        )}
        {recording && !s.autopilot && <p>{t('mapRoamHow')}</p>}
        <h3>{t('mapPlaces')}</h3>
        {driver && spots > 0 && (
          <form className="mapName" onSubmit={(e) => void add(e)}>
            <input
              type="text"
              aria-label={t('mapName')}
              placeholder={t('mapName')}
              maxLength={40}
              value={name}
              disabled={lost}
              onChange={(e) => set(e.target.value)}
            />
            <Button disabled={lost || !name.trim()}>{t('mapNameHere')}</Button>
          </form>
        )}
        {!places.length && <p>{t('mapNoPlaces')}</p>}
        <div className="rows mapPlaces">
          {places.map((place) => (
            <div key={place.id}>
              <span>{place.name}</span>
              {driver && (
                <span>
                  <Button
                    aria-label={t('mapRename') + ': ' + place.name}
                    onClick={() => rename(place.id, place.name)}
                  >
                    <Pencil size={15} />
                  </Button>
                  <Button
                    aria-label={t('delete') + ': ' + place.name}
                    onClick={() =>
                      void change(request<HomeMap>(path + '/places/' + place.id, undefined, 'DELETE'))
                    }
                  >
                    <Trash2 size={15} />
                  </Button>
                </span>
              )}
            </div>
          ))}
        </div>
        {admin && spots > 0 && (
          <Button
            variant="danger"
            onClick={() => {
              if (confirm(t('mapClearConfirm'))) void change(request<HomeMap>(path, undefined, 'DELETE'))
            }}
          >
            <Trash2 size={16} />
            {t('mapClear')}
          </Button>
        )}
      </section>
    </div>
  )
}
