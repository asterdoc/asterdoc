export interface ArtifactPart {
  artifact: unknown
  path: (string | number)[]
}

function member(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined
}

export function withInlineParts(artifact: unknown, path: (string | number)[] = []): ArtifactPart[] {
  const contents = member(artifact, 'kind') === 'bundle' ? member(artifact, 'contents') : undefined
  const parts = Array.isArray(contents)
    ? contents.flatMap((item, index) =>
        member(item, 'type') === 'inline' && member(item, 'artifact') !== undefined
          ? withInlineParts(member(item, 'artifact'), [...path, 'contents', index, 'artifact'])
          : [],
      )
    : []
  return [{ artifact, path }, ...parts]
}

export function atPath<T extends { path?: ReadonlyArray<unknown> }>(
  issues: readonly T[],
  path: ArtifactPart['path'],
): T[] {
  return path.length === 0 ? [...issues] : issues.map((issue) => ({ ...issue, path: [...path, ...(issue.path ?? [])] }))
}
