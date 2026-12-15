import { MAX_UPLOAD_BYTES } from '../../shared/domain/uploads'
import { ServiceError } from './errors'
import { withoutImageMetadata } from './imageMetadata'

/** Largest document accepted for any upload (30 MB, shared/domain/uploads.ts). */
export const MAX_DOCUMENT_BYTES = MAX_UPLOAD_BYTES

export type DocumentMime = 'application/pdf' | 'image/jpeg' | 'image/png'

const SIGNATURES: { mime: DocumentMime; bytes: number[] }[] = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2D] }, // %PDF-
  { mime: 'image/jpeg', bytes: [0xFF, 0xD8, 0xFF] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] },
]
const ALL_MIMES = SIGNATURES.map(signature => signature.mime)

/**
 * The type of a document judged by its first bytes only (a file name or the type the browser reports proves nothing);
 * null for anything but PDF, JPEG and PNG.
 */
export function detectDocumentMime(bytes: Uint8Array): DocumentMime | null {
  const match = SIGNATURES.find(signature =>
    bytes.length >= signature.bytes.length && signature.bytes.every((byte, index) => bytes[index] === byte))
  return match?.mime ?? null
}

/**
 * The checks of every uploaded document: at most MAX_DOCUMENT_BYTES (413 document_too_large) and, by its first bytes,
 * one of the `accepted` types (400 with `invalidCode`). Returns the detected type, which is the one to store.
 */
export function checkedDocumentFile(
  data: Uint8Array, accepted: readonly DocumentMime[] = ALL_MIMES, invalidCode = 'document_type_invalid',
): DocumentMime {
  if (data.length > MAX_DOCUMENT_BYTES) throw new ServiceError(413, 'document_too_large')
  const mime = detectDocumentMime(data)
  if (mime === null || !accepted.includes(mime)) throw new ServiceError(400, invalidCode)
  return mime
}

/**
 * checkedDocumentFile plus the bytes to store: a photo (JPEG, PNG) without its metadata (GPS position, camera, names –
 * server/lib/imageMetadata.ts), a PDF as it came. Every upload that accepts pictures stores `data` from here.
 */
export function storedDocumentFile(
  data: Buffer, accepted: readonly DocumentMime[] = ALL_MIMES, invalidCode = 'document_type_invalid',
): { mimeType: DocumentMime; data: Buffer } {
  const mimeType = checkedDocumentFile(data, accepted, invalidCode)
  return { mimeType, data: withoutImageMetadata(data, mimeType) }
}

/** File extension (without dot) of a detected type. */
export const DOCUMENT_EXTENSIONS: Record<DocumentMime, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
}
