import { readFileSync, writeFileSync } from 'node:fs'
import { readGalleryMediaOrigin } from '../src/config/galleryMediaOrigin.ts'
import { readSubmissionUploadOrigin } from '../src/config/submissionUploadOrigin.ts'

const configuredUpload = process.env.VITE_SUBMISSION_UPLOAD_ORIGIN
const configuredGallery = process.env.VITE_GALLERY_MEDIA_ORIGIN
const diagnosticsEnabled = process.env.VITE_ENABLE_LOCAL_DIAGNOSTICS === 'true'
const uploadOrigin = readSubmissionUploadOrigin(configuredUpload, diagnosticsEnabled)
const galleryOrigin = readGalleryMediaOrigin(configuredGallery, diagnosticsEnabled)
if (configuredUpload && !uploadOrigin) throw new Error('Configure uma única origem válida para o armazenamento de envio.')
if (configuredGallery && !galleryOrigin) throw new Error('Configure uma única origem válida para a mídia privada da galeria.')

const template = readFileSync(new URL('default.conf', import.meta.url), 'utf8')
const connectRule = "connect-src 'self';"
const imageRule = "img-src 'self' data: blob:;"
const mediaRule = "media-src 'self' blob:;"
if (![connectRule, imageRule, mediaRule].every(rule => template.includes(rule))) {
  throw new Error('As diretivas connect-src, img-src e media-src padrão não estão disponíveis.')
}

const configured = template
  .replace(connectRule, uploadOrigin ? `connect-src 'self' ${uploadOrigin};` : connectRule)
  .replace(imageRule, galleryOrigin ? `img-src 'self' data: blob: ${galleryOrigin};` : imageRule)
  .replace(mediaRule, galleryOrigin ? `media-src 'self' blob: ${galleryOrigin};` : mediaRule)
writeFileSync(new URL('compiled.conf', import.meta.url), configured)
