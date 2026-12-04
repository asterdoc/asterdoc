type JsonSchema = Record<string, unknown>

interface Shape {
  [member: string]: Shape | [Shape] | true
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function segmentsOf(key: string): string[] {
  return key.match(/[^.[\]]+/g) ?? []
}

function childOf(schema: JsonSchema | undefined, segment: string): JsonSchema | undefined {
  if (schema?.type === 'array') return /^\d+$/.test(segment) && isRecord(schema.items) ? schema.items : undefined
  const properties = schema?.properties
  if (!isRecord(properties) || !Object.hasOwn(properties, segment)) return undefined
  const child = properties[segment]
  return isRecord(child) ? child : undefined
}

function schemaAt(schema: JsonSchema, segments: readonly string[]): JsonSchema | undefined {
  return segments.reduce<JsonSchema | undefined>((current, segment) => childOf(current, segment), schema)
}

const MAX_SEGMENTS = 16

const emptyShape = (): Shape => Object.create(null) as Shape

function add(shape: Shape, segments: readonly string[]): void {
  const [head, ...rest] = segments
  if (head === undefined) return
  const inList = rest[0] !== undefined && /^\d+$/.test(rest[0])
  const members = inList ? rest.slice(1) : rest
  const known = shape[head]
  const inner: Shape = Array.isArray(known) ? known[0] : isRecord(known) ? (known as Shape) : emptyShape()
  add(inner, members)
  const value = Object.keys(inner).length === 0 ? true : inner
  shape[head] = inList ? [value === true ? emptyShape() : inner] : value
}

function shapeText(shape: Shape): string {
  const members = Object.entries(shape).map(([name, value]) => {
    const inner =
      value === true
        ? '...'
        : Array.isArray(value)
          ? Object.keys(value[0]).length === 0
            ? '[...]'
            : `[${shapeText(value[0])}]`
          : shapeText(value)
    return `${JSON.stringify(name)}: ${inner}`
  })
  return `{ ${members.join(', ')} }`
}

/**
 * The refusal of keys an object does not have. A key written as a path
 * (`residence.street`, `children[0].name`) that names a value of the form is
 * answered with the nested shape to write; any other key is only named. `roles`
 * are the party roles of the form.
 */
export function unknownFieldsMessage(
  keys: readonly string[],
  schema: JsonSchema | undefined,
  atFields: boolean,
  roles: readonly string[] = [],
): string {
  const shape = emptyShape()
  const parties = emptyShape()
  for (const key of keys) {
    const segments = segmentsOf(key)
    if (segments.length > MAX_SEGMENTS) continue
    const [head, ...rest] = segments
    if (atFields && rest.length > 0 && head === 'parties' && childOf(schema, 'parties') === undefined) {
      if (roles.includes(segments[1]!)) add(parties, segments)
      continue
    }
    const path = atFields && head === 'fields' && childOf(schema, 'fields') === undefined ? rest : segments
    if (segments.length > 1 && path.length > 0 && schema && schemaAt(schema, path)) add(shape, path)
  }
  const nested = [
    ...(Object.keys(shape).length > 0
      ? [`A key is one name, not a path: nest the value, as ${shapeText(atFields ? { fields: shape } : shape)}.`]
      : []),
    ...(Object.keys(parties).length > 0 ? [`A party goes next to "fields": ${shapeText(parties)}.`] : []),
  ]
  return [`Unknown field(s): ${keys.join(', ')}`, ...nested].join('. ')
}

/** {@link unknownFieldsMessage} for keys found at `path` in a payload validated against `schema`. */
export function unknownFieldsAt(
  schema: JsonSchema,
  path: ReadonlyArray<string | number>,
  keys: readonly string[],
  roles: readonly string[],
): string {
  const segments = path.map(String)
  return unknownFieldsMessage(
    keys,
    schemaAt(schema, segments),
    segments.length === 1 && segments[0] === 'fields',
    roles,
  )
}
