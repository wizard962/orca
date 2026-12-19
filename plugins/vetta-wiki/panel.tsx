import {
  atom,
  Badge,
  Button,
  Card,
  Heading,
  Row,
  Select,
  Stack,
  Text,
  plugin,
  read,
  set,
  type PanelContext
} from 'orca'

type View = { ids: string[]; error: string } & (
  | { id?: undefined }
  | {
      id: string
      busy: boolean
      auto: boolean
      total: number
      status: { indexed: number; pending: number; failed: number; orphans: number; damaged: number }
      tags: { tag: string; count: number }[]
      pages: { id: string; title: string; summary: string; tags: string[] }[]
    }
)

declare module 'orca' {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests {
    'wiki.view': { input: { libraryId: string; tag: string; offset: number }; output: View }
  }
}

const view = atom<View | null>(null)
const failure = atom('')
let libraryId = '',
  tag = '',
  offset = 0,
  sequence = 0
async function run(action = 'view', params = {}) {
  const version = ++sequence
  try {
    if (action !== 'view') {
      await plugin.request(`wiki.${action}`, { libraryId, ...params })
    }
    const data = await plugin.request('wiki.view', { libraryId, tag, offset })
    if (version !== sequence) {
      return
    }
    libraryId = data.id || ''
    set(failure, '')
    set(view, data)
  } catch (e) {
    if (version === sequence) {
      set(failure, String(e))
    }
  }
}
export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(plugin.on('wiki.changed', () => void run()))
  void run()
}
export default function Panel() {
  const data = read(view)
  const error = read(failure) || data?.error
  if (!data?.id) {
    return (
      <Stack>
        <Heading>Vetta Wiki</Heading>
        <Text muted>
          {error || (data ? '在插件设置中登记知识库，然后重启插件。' : '正在读取知识库…')}
        </Text>
      </Stack>
    )
  }
  const s = data.status
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>知识库</Heading>
        <Badge>{data.busy ? '扫描或加工中' : data.auto ? '自动加工' : '仅索引'}</Badge>
      </Row>
      <Select
        label="知识库"
        labelHidden
        value={data.id}
        options={data.ids.map((value) => ({ value, label: value }))}
        onChange={(id) => {
          libraryId = id
          tag = ''
          offset = 0
          void run()
        }}
      />
      <Row wrap gap="xs">
        <Badge>已索引 {s.indexed}</Badge>
        <Badge>待处理 {s.pending}</Badge>
        <Badge tone={s.failed ? 'warning' : 'neutral'}>失败 {s.failed}</Badge>
        <Badge>孤儿 {s.orphans}</Badge>
      </Row>
      {s.damaged ? <Text tone="warning">{s.damaged} 页元数据损坏，已跳过</Text> : null}
      {error ? <Text tone="danger">{error}</Text> : null}
      <Row wrap>
        <Button icon="refresh" disabled={data.busy} onPress={() => void run('scan')}>
          扫描
        </Button>
        <Button
          variant="outline"
          disabled={!s.failed || data.busy || !data.auto}
          onPress={() => void run('scan', { retry: true })}
        >
          重试失败项
        </Button>
      </Row>
      <Select
        label="标签"
        value={tag ? `t:${tag}` : '*'}
        options={[
          { value: '*', label: '全部页面' },
          ...data.tags.map(({ tag, count }) => ({ value: `t:${tag}`, label: `${tag} · ${count}` }))
        ]}
        onChange={(value) => {
          tag = value.slice(2)
          offset = 0
          void run()
        }}
      />
      {!data.pages.length ? <Text muted>暂无匹配页面</Text> : null}
      {data.pages.map((p) => (
        <Card key={p.id} description={p.summary}>
          <Button variant="ghost" icon="file-text" onPress={() => void run('open', { id: p.id })}>
            {p.title}
          </Button>
          <Text muted size="xs">
            {p.tags.join(' · ')}
          </Text>
        </Card>
      ))}
      {offset || data.total > 25 ? (
        <Row justify="between">
          <Button
            disabled={!offset}
            onPress={() => {
              offset -= 25
              void run()
            }}
          >
            上一页
          </Button>
          <Text muted>{data.total} 页</Text>
          <Button
            disabled={offset + 25 >= data.total}
            onPress={() => {
              offset += 25
              void run()
            }}
          >
            下一页
          </Button>
        </Row>
      ) : null}
    </Stack>
  )
}
