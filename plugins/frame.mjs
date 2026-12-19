export const main = document.querySelector('main')
export const bar = document.querySelector('header')
export const status = document.querySelector('output')
export function element(tag, text = '') {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
export function button(text, action) {
  const el = element('button', text)
  el.onclick = action
  bar.append(el)
  return el
}
export function watch(render) {
  let version = -1,
    active
  function update(doc) {
    if (doc.version <= version) {
      return
    }
    version = doc.version
    active?.abort()
    const controller = new AbortController()
    active = controller
    main.replaceChildren()
    main.className = ''
    main.onscroll = null
    bar.replaceChildren()
    status.replaceChildren()
    const { signal } = controller
    const fail = (error) => {
      if (signal.aborted) {
        return
      }
      controller.abort()
      status.textContent = error?.message || String(error)
    }
    Promise.resolve()
      .then(() => {
        if (!signal.aborted) {
          return render(doc, signal, fail)
        }
      })
      .catch(fail)
  }
  const subscription = window.orca.document.onDidChange(update)
  window.orca.document
    .get()
    .then(update)
    .catch((error) => {
      if (!active) {
        status.textContent = error.message
      }
    })
  window.addEventListener(
    'pagehide',
    () => {
      subscription.dispose()
      active?.abort()
      version = Infinity
    },
    { once: true }
  )
}
export function imageView(url, signal, fail) {
  main.classList.add('center')
  const img = element('img')
  img.alt = 'Image preview'
  img.draggable = false
  let zoom = 1
  function resize(next) {
    zoom = Math.max(0.1, Math.min(8, next))
    img.style.width = `${(img.naturalWidth || 300) * zoom}px`
    reset.textContent = `${Math.round(zoom * 100)}%`
  }
  button('−', () => resize(zoom / 1.25)).ariaLabel = 'Zoom out'
  const reset = button('100%', () => resize(1))
  button('+', () => resize(zoom * 1.25)).ariaLabel = 'Zoom in'
  function fit() {
    if (main.clientWidth <= 0 || main.clientHeight <= 0) {
      return resize(1)
    }
    resize(
      Math.min(
        1,
        main.clientWidth / (img.naturalWidth || 300),
        main.clientHeight / (img.naturalHeight || 150)
      )
    )
  }
  button('Fit', fit)
  img.onload = fit
  img.onerror = () => {
    if (signal.aborted) {
      return
    }
    const message = 'Cannot decode this image.'
    if (fail) {
      fail(new Error(message))
    } else {
      status.textContent = message
    }
  }
  img.style.cssText = 'cursor:grab;touch-action:none'
  img.onpointerdown = (e) => {
    img.setPointerCapture(e.pointerId)
    const x = e.clientX + main.scrollLeft,
      y = e.clientY + main.scrollTop
    img.onpointermove = (event) => main.scrollTo(x - event.clientX, y - event.clientY)
  }
  img.onlostpointercapture = () => {
    img.onpointermove = null
  }
  main.append(img)
  img.src = url
  return img
}
