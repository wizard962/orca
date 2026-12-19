import { linkRecordWrite } from '../../record-transitions/keyed-record-transitions'

export function withActiveWorktreeValue<T>(
  record: Record<string, T>,
  worktreeId: string,
  value: T
): Record<string, T> {
  // Unchanged entries keep the map identity so session persistence does not rebuild 1,800-key maps.
  if (
    (value === null && record[worktreeId] == null) ||
    (Object.hasOwn(record, worktreeId) && record[worktreeId] === value)
  ) {
    return record
  }
  return linkRecordWrite({ ...record, [worktreeId]: value }, record, [worktreeId])
}
