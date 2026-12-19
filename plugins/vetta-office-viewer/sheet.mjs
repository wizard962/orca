import { read, utils } from 'xlsx'
import { element, main, bar } from '../frame.mjs'
export function spreadsheet(bytes, signal) {
  const workbook = read(bytes, {
    type: 'array',
    cellHTML: false,
    cellFormula: false,
    bookVBA: false
  })
  if (!workbook.SheetNames.length) {
    throw new Error('This workbook contains no worksheets.')
  }
  const select = element('select')
  select.ariaLabel = 'Worksheet'
  for (const name of workbook.SheetNames) {
    select.append(element('option', name))
  }
  bar.append(select)
  const observer = new ResizeObserver(() => main.onscroll?.())
  observer.observe(main)
  signal.addEventListener('abort', () => observer.disconnect())
  select.onchange = () => {
    const sheet = workbook.Sheets[workbook.SheetNames[select.selectedIndex]]
    const range = utils.decode_range(sheet['!ref'] || 'A1')
    const width = 144,
      height = 26
    const rows = Math.min(1048576, range.e.r + 1) + 1,
      cols = Math.min(16384, range.e.c + 1) + 1
    const grid = element('div')
    grid.className = 'sheet'
    grid.style.width = `${cols * width}px`
    grid.style.height = `${rows * height}px`
    main.replaceChildren(grid)
    main.scrollTo(0, 0)
    function draw() {
      const top = Math.floor(main.scrollTop / height),
        left = Math.floor(main.scrollLeft / width)
      const endRow = Math.min(rows, top + Math.ceil(main.clientHeight / height) + 2)
      const endCol = Math.min(cols, left + Math.ceil(main.clientWidth / width) + 2)
      const cells = document.createDocumentFragment()
      for (let r = top; r < endRow; r++) {
        for (let c = left; c < endCol; c++) {
          const address = c ? utils.encode_col(c - 1) : ''
          const value = !r ? address : !c ? String(r) : utils.format_cell(sheet[address + r])
          const cell = element('div', value)
          cell.className = r && c ? 'cell' : 'cell label'
          cell.title = value
          cell.style.cssText = `top:${r * height}px;left:${c * width}px;width:${width}px;height:${height}px`
          cells.append(cell)
        }
      }
      grid.replaceChildren(cells)
    }
    main.onscroll = draw
    draw()
  }
  select.onchange()
}
