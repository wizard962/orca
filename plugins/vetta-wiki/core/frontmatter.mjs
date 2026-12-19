// Adapted from Open Vetta runtime-knowledge (Apache-2.0). See NOTICE.
import { parse, stringify } from '../vendor/yaml.mjs'
import { WIKI_FRONTMATTER_FIELDS } from './types.mjs'
const FIELD_SET = new Set(WIKI_FRONTMATTER_FIELDS)
class WikiFrontmatterError extends Error {
  constructor(message) {
    super(message)
    this.name = 'WikiFrontmatterError'
  }
}
const isStringArray = (value) => Array.isArray(value) && value.every((v) => typeof v === 'string')
function validateWikiFrontmatter(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new WikiFrontmatterError('frontmatter 必须是对象')
  }
  const obj = input
  const unknown = Object.keys(obj).filter((k) => !FIELD_SET.has(k))
  if (unknown.length > 0) {
    throw new WikiFrontmatterError(`封闭 schema 不允许的字段: ${unknown.join(', ')}`)
  }
  const requireString = (key) => {
    const v = obj[key]
    if (typeof v !== 'string' || v.length === 0) {
      throw new WikiFrontmatterError(`字段 ${String(key)} 必须是非空字符串`)
    }
    return v
  }
  if (typeof obj.summary !== 'string' || !isStringArray(obj.tags)) {
    throw new WikiFrontmatterError('summary 必须是字符串，tags 必须是字符串数组')
  }
  const orphanedAt = obj.orphaned_at
  if (orphanedAt !== null && typeof orphanedAt !== 'string') {
    throw new WikiFrontmatterError('字段 orphaned_at 必须是字符串或 null')
  }
  return {
    id: requireString('id'),
    source: requireString('source'),
    source_path: requireString('source_path'),
    source_hash: requireString('source_hash'),
    tags: [...obj.tags],
    title: requireString('title'),
    summary: obj.summary,
    created_at: requireString('created_at'),
    updated_at: requireString('updated_at'),
    orphaned_at: orphanedAt ?? null
  }
}
function orderFrontmatter(fm) {
  const ordered = {}
  for (const field of WIKI_FRONTMATTER_FIELDS) {
    ordered[field] = fm[field]
  }
  return ordered
}
function serializeWikiPage(frontmatter, body) {
  const validated = validateWikiFrontmatter(frontmatter)
  const yamlString = stringify(orderFrontmatter(validated))
  const normalizedBody = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return `---
${yamlString}---

${normalizedBody.trim()}
`
}
function parseWikiPage(content) {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!normalized.startsWith('---\n')) {
    throw new WikiFrontmatterError('wiki 页缺少 frontmatter')
  }
  const endIndex = normalized.indexOf('\n---', 3)
  if (endIndex === -1) {
    throw new WikiFrontmatterError('wiki 页 frontmatter 未闭合')
  }
  const yamlString = normalized.slice(4, endIndex)
  const body = normalized.slice(endIndex + 4).trim()
  const raw = parse(yamlString, { maxAliasCount: 0 })
  const frontmatter = validateWikiFrontmatter(raw)
  return { frontmatter, body }
}
export { WikiFrontmatterError, parseWikiPage, serializeWikiPage, validateWikiFrontmatter }
