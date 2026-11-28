import { showCivil } from '../../utils/showCivil'
import type { GalleryItem, GalleryMediaType } from './galleryService'

const mediaNames: Record<GalleryMediaType, string> = {
  text: 'depoimento em texto',
  photo: 'foto',
  audio: 'áudio',
  video: 'vídeo',
}

export function galleryMediaName(type: GalleryMediaType) {
  return mediaNames[type]
}

export function GalleryItemMetadata({ item }: { item: GalleryItem }) {
  return (
    <>
      <p className="gallery-item-type">{galleryMediaName(item.mediaType)}</p>
      <p><time dateTime={item.receivedAt}>{showCivil(item.receivedAt)}</time></p>
      {item.caption && <p className="gallery-item-caption">{item.caption}</p>}
      {item.state === 'processing' && <p className="gallery-item-state">Processando</p>}
      {item.state === 'unavailable' && <p className="gallery-item-state">Mídia temporariamente indisponível.</p>}
    </>
  )
}
