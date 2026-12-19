export const fallback = 'Use Orca’s native player or open the file externally.'
export function mediaSource(type, bytes, signal) {
  if (bytes.byteLength > 48 * 1024 * 1024) {
    throw new Error(`Media exceeds 48 MiB. ${fallback}`)
  }
  const kind = ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a'].includes(type)
    ? 'audio'
    : ['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(type)
      ? 'video'
      : 'image'
  const subtype =
    {
      jpg: 'jpeg',
      mp3: 'mpeg',
      m4a: 'mp4',
      mov: 'quicktime',
      mkv: 'x-matroska',
      avi: 'x-msvideo',
      ico: 'x-icon'
    }[type] ?? type
  signal.throwIfAborted()
  const url = URL.createObjectURL(new Blob([bytes], { type: `${kind}/${subtype}` }))
  signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true })
  return { kind, url }
}
