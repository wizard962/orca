import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useShallow } from '@/store/shallow'
import { useTranslate } from '@/i18n/use-translate'

const loadPreviewReader = () =>
  import('@/components/editor/external-changes/reload-from-disk/editor-reload-tab-state')

export function Preview({ worktreeId }: { worktreeId: string }) {
  const t = useTranslate()
  const files = useAppStoreKey(
    'openFiles',
    useShallow((files) =>
      files.filter(
        (file) =>
          file.worktreeId === worktreeId &&
          file.mode === 'edit' &&
          !file.isUntitled &&
          !file.externalMutation &&
          !file.pendingOwnerMigration
      )
    )
  )
  const [id, select] = useState<string>()
  const file = files.find((item) => item.id === id)
  const [preview, setPreview] = useState<{ id: string; content: string }>()
  useEffect(() => {
    if (!file) {
      return
    }
    let live = true
    const failed = () => {
      if (live) {
        setPreview({ id: file.id, content: t('workbench.noPreview', 'Preview unavailable') })
      }
    }
    void loadPreviewReader()
      .then(async ({ readDisk, stillSameTab }) => {
        if (!live) {
          return
        }
        const result = await readDisk(useAppStore.getState(), file, false)
        if (!live) {
          return
        }
        if (result.isBinary || !stillSameTab(file)) {
          failed()
          return
        }
        setPreview({
          id: file.id,
          content:
            result.content.length > 100000
              ? `${result.content.slice(0, 100000)}\n\n${t('workbench.truncated', 'Preview truncated')}`
              : result.content
        })
      })
      .catch(failed)
    return () => {
      live = false
    }
  }, [file, t])
  return (
    <div className="flex h-full flex-col gap-2 p-3 text-sm">
      <h2 className="font-medium">{t('workbench.preview', 'Saved file preview')}</h2>
      <div className="scrollbar-sleek max-h-48 overflow-auto">
        {files.length === 0 && (
          <p className="text-muted-foreground">
            {t('workbench.noFiles', 'Open a text file in Orca IDE to preview it here.')}
          </p>
        )}
        {files.map((item) => (
          <Button
            key={item.id}
            variant="ghost-inset"
            size="sm"
            className="w-full justify-start"
            onClick={() => select(item.id)}
          >
            <span className="truncate">{item.relativePath}</span>
          </Button>
        ))}
      </div>
      {file && (
        <pre className="scrollbar-sleek flex-1 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">
          {preview?.id === file.id ? preview.content : '…'}
        </pre>
      )}
    </div>
  )
}
