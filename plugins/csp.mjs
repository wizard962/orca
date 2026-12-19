import { readFile } from 'node:fs/promises'

// Pin each substitution to the audited source. Dependency upgrades must recheck it.
export const csp = {
  name: 'isolated-frame',
  setup(build) {
    function replace(filter, before, after) {
      build.onLoad({ filter }, async ({ path }) => {
        const source = await readFile(path, 'utf8')
        if (!source.includes(before)) {
          throw new Error(`Review isolated frame patch for ${path}`)
        }
        return { contents: source.replace(before, () => after), loader: 'js' }
      })
    }
    replace(
      /jszip\.min\.js$/,
      '"function"!=typeof e&&(e=new Function(""+e));',
      'if(typeof e!=="function")throw TypeError("Callback required");'
    )
    replace(
      /docx-preview\.mjs$/,
      'span.innerHTML = `&#x${elem.char};`;',
      'const cp = parseInt(elem.char, 16); span.textContent = cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";'
    )
  }
}
