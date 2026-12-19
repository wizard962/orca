import { watch, main, element, button, imageView } from '../frame.mjs'
import { sanitize } from './sanitize.mjs'
watch(({ content: { text } }, signal) => {
  const source = element('pre', text)
  const toggle = button('Source', () => {
    source.hidden = !source.hidden
    toggle.ariaPressed = String(!source.hidden)
    main.classList.toggle('center', source.hidden)
    main.classList.toggle('grid', source.hidden && grid.ariaPressed === 'true')
    if (img) {
      img.hidden = !source.hidden
    }
  })
  const grid = button('Checkerboard', () => {
    grid.ariaPressed = String(grid.ariaPressed !== 'true')
    main.classList.toggle('grid', source.hidden && grid.ariaPressed === 'true')
  })
  source.hidden = true
  main.append(source)
  grid.click()
  let img
  img = imageView(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitize(text))}`, signal)
})
