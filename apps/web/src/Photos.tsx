import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Camera, Download, Images, Trash2 } from 'lucide-react'
import { Button } from '@robos/ui'
import { get, request } from '@robos/sdk'
import i18n, { t } from './i18n'
import { attempt, client, useLive } from './store'
import { takePhoto } from './buttons'

const path = '/photos'
const step = 12
// Photos taken here, with the controller or by the assistant.
export function Photos() {
  const { role } = useLive((x) => x.user)
  const online = useLive((x) => !!x.state?.camera)
  const { data } = useQuery({ queryKey: [path], queryFn: () => get(path), refetchInterval: 10000 })
  const [limit, show] = useState(step)
  async function remove(id: string) {
    if (!confirm(t('photoDeleteConfirm'))) return
    await request(path + '/' + id, undefined, 'DELETE')
    await client.invalidateQueries({ queryKey: [path] })
  }
  return (
    <section className="panel form photos" aria-labelledby="photos">
      <div className="chatHead">
        <h2 id="photos">
          <Images />
          {t('photos')} · {data?.length ?? '—'}
        </h2>
        {role !== 'viewer' && (
          <Button disabled={!online} onClick={() => void takePhoto()}>
            <Camera size={16} />
            {t('photoTake')}
          </Button>
        )}
      </div>
      {!data?.length ? (
        <p>{t('photosEmpty')}</p>
      ) : (
        <div className="photoGrid">
          {data.slice(0, limit).map(({ id, time }) => {
            const url = '/api/v1' + path + '/' + id
            const taken = new Date(time).toLocaleString(i18n.language, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })
            return (
              <figure key={id}>
                <a href={url} target="_blank" rel="noreferrer">
                  <img src={url} alt={t('photo') + ' ' + taken} loading="lazy" />
                </a>
                <figcaption>
                  <span>{taken}</span>
                  <a href={url} download={'RobOS-' + id} aria-label={t('download') + ' ' + taken}>
                    <Download size={16} />
                  </a>
                  {role === 'admin' && (
                    <button
                      aria-label={t('delete') + ' ' + taken}
                      onClick={() => void attempt(remove(id))}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </figcaption>
              </figure>
            )
          })}
        </div>
      )}
      {!!data && data.length > limit && (
        <Button onClick={() => show(limit + step)}>{t('showMore')}</Button>
      )}
    </section>
  )
}
