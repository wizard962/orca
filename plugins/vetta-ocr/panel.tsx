import {
  atom,
  read,
  set,
  plugin,
  Stack,
  Row,
  Heading,
  Button,
  Input,
  Text,
  Code,
  Select
} from 'orca'

const directory = atom('')
const folder = atom('')
const files = atom<string[]>([])
const file = atom('')
const pages = atom('')
const job = atom({ jobId: '', state: '', index: 0, count: 1, text: '' })
const error = atom('')

async function request(name, data) {
  set(error, '')
  try {
    const result = await plugin.request(name, data)
    if (name === 'ocr.files') {
      set(files, result)
    } else {
      set(job, result)
    }
  } catch (err) {
    set(error, String(err))
  }
}

export function setup(ctx) {
  ctx.subscriptions.push(plugin.on('ocr.progress', (result) => set(job, result)))
  void request('ocr.job', {})
}

export default function Panel() {
  const { state, jobId, index, count, text } = read(job)
  const busy = state === 'running'
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>PP-OCRv5</Heading>
        <Button disabled={busy} onPress={() => request('ocr.start', { action: 'status' })}>
          Verify
        </Button>
      </Row>
      <Input
        label="Offline model directory"
        placeholder="Absolute path"
        value={read(directory)}
        onChange={(v) => set(directory, v)}
      />
      <Button
        disabled={busy || !read(directory)}
        onPress={() => request('ocr.start', { action: 'import', directory: read(directory) })}
      >
        Import and verify
      </Button>
      <Heading>Local workspace</Heading>
      <Input label="Folder" placeholder="." value={read(folder)} onChange={(v) => set(folder, v)} />
      <Button onPress={() => request('ocr.files', { directory: read(folder) })}>
        List images and PDFs
      </Button>
      {read(files).length ? (
        <Select
          label="Files"
          options={read(files).map((value) => ({ label: value, value }))}
          onChange={(v) => set(file, v)}
        />
      ) : null}
      <Input label="File path" value={read(file)} onChange={(v) => set(file, v)} />
      <Input
        label="PDF pages"
        placeholder="All or 1-3,5"
        value={read(pages)}
        onChange={(v) => set(pages, v)}
      />
      <Row>
        <Button
          disabled={busy || !read(file)}
          onPress={() =>
            request('ocr.start', { action: 'read', file: read(file), pageRange: read(pages) })
          }
        >
          Recognize
        </Button>
        {busy ? (
          <Button onPress={() => request('ocr.job', { jobId, cancel: true })}>Cancel</Button>
        ) : null}
      </Row>
      {read(error) ? <Text tone="danger">{read(error)}</Text> : null}
      <Text muted>{state}</Text>
      {text ? <Code block>{text}</Code> : null}
      {count > 1 ? (
        <Row>
          <Button disabled={!index} onPress={() => request('ocr.job', { jobId, index: index - 1 })}>
            Previous
          </Button>
          <Text>
            {index + 1} / {count}
          </Text>
          <Button
            disabled={index + 1 >= count}
            onPress={() => request('ocr.job', { jobId, index: index + 1 })}
          >
            Next
          </Button>
        </Row>
      ) : null}
    </Stack>
  )
}
