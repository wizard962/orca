import { watch, main, element, button, imageView, status } from '../frame.mjs'
import { mediaSource, fallback } from './media.mjs'
watch(({ fileType, content: { bytes } }, signal, fail) => {
  const { kind, url } = mediaSource(fileType, bytes, signal)
  if (kind === 'image') {
    imageView(url, signal, fail)
    return
  }
  const player = element(kind)
  player.controls = true
  player.preload = 'metadata'
  player.onerror = () => fail(new Error(`Unsupported media. ${fallback}`))
  const loop = button('Loop', () => {
    player.loop = !player.loop
    loop.ariaPressed = String(player.loop)
  })
  if (kind === 'video') {
    main.classList.add('center')
  } else {
    player.onloadedmetadata = async () => {
      if (signal.aborted) {
        return
      }
      if (!(player.duration <= 600) || bytes.byteLength > 16 * 1024 * 1024) {
        status.textContent = 'Waveform skipped for long or large audio. Playback is available.'
        return
      }
      try {
        const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes.slice(0))
        if (signal.aborted) {
          return
        }
        const wave = element('canvas')
        wave.className = 'wave'
        wave.width = 960
        wave.height = 160
        const ctx = wave.getContext('2d'),
          samples = audio.getChannelData(0)
        ctx.fillStyle = getComputedStyle(main).color
        for (let x = 0; x < wave.width; x++) {
          let peak = 0
          for (
            let i = Math.floor((x * samples.length) / wave.width);
            i < ((x + 1) * samples.length) / wave.width;
            i++
          ) {
            peak = Math.max(peak, Math.abs(samples[i]))
          }
          ctx.fillRect(x, 80 - peak * 80, 1, Math.max(1, peak * 160))
        }
        main.prepend(wave)
      } catch {
        if (!signal.aborted) {
          status.textContent = 'Waveform unavailable for this codec.'
        }
      }
    }
  }
  signal.addEventListener('abort', () => {
    player.onerror = null
    player.onloadedmetadata = null
    player.pause()
    player.removeAttribute('src')
    player.load()
  })
  main.append(player)
  player.src = url
})
