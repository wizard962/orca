const svg = 'http://www.w3.org/2000/svg'
const allowed = new Set(
  'svg g defs title desc path rect circle ellipse line polyline polygon text tspan textPath linearGradient radialGradient stop pattern clipPath mask marker symbol use'.split(
    ' '
  )
)
export function sanitize(text) {
  if (/<!DOCTYPE/i.test(text)) {
    throw new Error('SVG document types are disabled.')
  }
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement
  if (root.localName !== 'svg' || root.namespaceURI !== svg) {
    throw new Error('Invalid SVG document.')
  }
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.namespaceURI !== svg || !allowed.has(el.localName)) {
      el.remove()
      continue
    }
    // Removing an attribute shifts the live NamedNodeMap.
    for (let i = el.attributes.length - 1; i >= 0; i--) {
      const attr = el.attributes[i]
      const name = attr.localName.toLowerCase(),
        value = attr.value.trim()
      if (
        name.startsWith('on') ||
        ['style', 'src', 'base', 'cursor'].includes(name) ||
        (name === 'href' && !/^#[\w.:-]+$/.test(value)) ||
        (/[\\]|\/\*|javascript:|data:|https?:|file:|\/\//i.test(value) &&
          attr.namespaceURI !== 'http://www.w3.org/2000/xmlns/') ||
        (/url\s*\(/i.test(value) && !/^url\(\s*#[\w.:-]+\s*\)$/i.test(value))
      ) {
        el.removeAttributeNode(attr)
      }
    }
  }
  const walker = root.ownerDocument.createTreeWalker(root, 64)
  const instructions = []
  while (walker.nextNode()) {
    instructions.push(walker.currentNode)
  }
  for (const instruction of instructions) {
    instruction.remove()
  }
  return new XMLSerializer().serializeToString(root)
}
