/** The longest text a field `pattern` is matched against. */
export const MAX_PATTERN_INPUT_LENGTH = 10_000

const INTERPRETED_LENGTH = 1_000
const MAX_INTERPRETED_STEPS = 6e7
const MAX_STEPS = 4e8
const MAX_POSITIONS = 1_500
const MAX_WORK = 20_000_000
const SHORT_REPEAT = 6
const GROUP_PASS_STEPS = 3
const MAX_PROPERTIES = 12

/** Syntax whose cost cannot be bounded: a backreference, a lookbehind, or an inline modifier. */
export class UnboundedSyntaxError extends Error {}

class AnalysisLimitError extends Error {}

class Budget {
  private left = MAX_WORK

  spend(work: number): void {
    this.left -= work
    if (this.left < 0) throw new AnalysisLimitError()
  }
}

type Node =
  | { kind: 'char'; source: string }
  | { kind: 'assertion' }
  | { kind: 'start' }
  | { kind: 'lookahead'; body: Node }
  | { kind: 'sequence'; items: Node[] }
  | { kind: 'choice'; options: Node[] }
  | { kind: 'repeat'; body: Node; min: number; max: number }

function parsePattern(pattern: string): Node {
  let index = 0

  const take = (syntax: RegExp): RegExpExecArray | undefined => {
    syntax.lastIndex = index
    const match = syntax.exec(pattern) ?? undefined
    if (match) index += match[0].length
    return match
  }

  const choice = (): Node => {
    const options = [sequence()]
    while (take(/\|/y)) options.push(sequence())
    return options.length === 1 ? options[0]! : { kind: 'choice', options }
  }

  const sequence = (): Node => {
    const items: Node[] = []
    while (index < pattern.length && pattern[index] !== '|' && pattern[index] !== ')') items.push(repeated(atom()))
    return items.length === 1 ? items[0]! : { kind: 'sequence', items }
  }

  const repeated = (body: Node): Node => {
    const quantifier = take(/(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})\??/y)
    if (!quantifier) return body
    const [, sign, from, comma, to] = quantifier
    if (sign) return { kind: 'repeat', body, min: sign === '+' ? 1 : 0, max: sign === '?' ? 1 : Infinity }
    return { kind: 'repeat', body, min: Number(from), max: comma ? (to ? Number(to) : Infinity) : Number(from) }
  }

  const atom = (): Node => {
    if (take(/\((?!\?)|\(\?:|\(\?<(?![=!])[^>]*>/y)) {
      const body = choice()
      index++
      return body
    }
    if (take(/\(\?[=!]/y)) {
      const body = choice()
      index++
      return { kind: 'lookahead', body }
    }
    if (take(/\(\?|\\[1-9k]/y)) throw new UnboundedSyntaxError()
    if (take(/\^/y)) return { kind: 'start' }
    if (take(/\$|\\[bB]/y)) return { kind: 'assertion' }
    const character = take(
      /\[(?:\\[^]|[^\]\\])*\]|\\(?:[pP]\{[^}]*\}|u\{[^}]*\}|u[dD][89abAB][\dA-Fa-f]{2}\\u[dD][c-fC-F][\dA-Fa-f]{2}|u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2}|c[A-Za-z]|[^])|[^]/uy,
    )!
    return { kind: 'char', source: character[0] }
  }

  return choice()
}

function isAnchored(node: Node): boolean {
  switch (node.kind) {
    case 'start':
      return true
    case 'sequence':
      for (const item of node.items) {
        if (isAnchored(item)) return true
        if (item.kind !== 'assertion') return false
      }
      return false
    case 'choice':
      return node.options.every(isAnchored)
    case 'repeat':
      return node.min > 0 && isAnchored(node.body)
    default:
      return false
  }
}

const LAST_CODE_POINT = 0x10ffff
const PLANE_PART = 0x1000

function everyCharacter(): string {
  const parts: string[] = []
  for (let start = 0; start < LAST_CODE_POINT; start += PLANE_PART) {
    parts.push(String.fromCodePoint(...Array.from({ length: PLANE_PART }, (_, offset) => start + offset)))
  }
  return parts.join('')
}

const MAX_REMEMBERED_PROPERTIES = 50
const rememberedProperties = new Map<string, readonly number[]>()

function propertyRunStarts(property: string, characters: () => string): readonly number[] {
  const known = rememberedProperties.get(property)
  if (known) return known
  const starts: number[] = []
  const text = characters()
  const run = new RegExp(`${property}+`, 'gu')
  for (let match = run.exec(text); match; match = run.exec(text)) {
    starts.push(match[0].codePointAt(0)!, text.codePointAt(run.lastIndex) ?? 0)
  }
  if (rememberedProperties.size >= MAX_REMEMBERED_PROPERTIES) rememberedProperties.clear()
  rememberedProperties.set(property, starts)
  return starts
}

const SHORTHAND_RUN_STARTS = [
  ...[0, 0x09, 0x0a, 0x0b, 0x0d, 0x0e, 0x20, 0x21, 0x30, 0x3a, 0x41, 0x5b, 0x5f, 0x60, 0x61, 0x7b, 0xa0, 0xa1],
  ...[0x1680, 0x1681, 0x2000, 0x200b, 0x2028, 0x202a, 0x202f, 0x2030, 0x205f, 0x2060, 0x3000, 0x3001],
  ...[0xfeff, 0xff00],
]

const CONTROL_ESCAPES: Readonly<Record<string, number>> = { t: 9, n: 10, v: 11, f: 12, r: 13, 0: 0, b: 8 }

const WRITTEN_CHARACTER =
  /\\(?<property>[pP]\{[^}]*\})|\\(?:u\{(?<braced>[\dA-Fa-f]+)\}|u(?<high>[dD][89abAB][\dA-Fa-f]{2})\\u(?<low>[dD][c-fC-F][\dA-Fa-f]{2})|u(?<unit>[\dA-Fa-f]{4})|x(?<byte>[\dA-Fa-f]{2})|c(?<control>[A-Za-z])|(?<escaped>[^]))|(?<plain>[^])/gu

function writtenPoint(groups: Record<string, string | undefined>): number {
  const { braced, high, low, unit, byte, control, escaped, plain } = groups
  if (high && low) return String.fromCharCode(Number.parseInt(high, 16), Number.parseInt(low, 16)).codePointAt(0)!
  const hex = braced ?? unit ?? byte
  if (hex) return Number.parseInt(hex, 16)
  if (control) return control.charCodeAt(0) % 32
  if (escaped) return CONTROL_ESCAPES[escaped] ?? escaped.codePointAt(0)!
  return plain!.codePointAt(0)!
}

function witnesses(sources: ReadonlySet<string>): string[] {
  const points = new Set<number>(SHORTHAND_RUN_STARTS)
  const properties = new Set<string>()
  for (const source of sources) {
    for (const { groups } of source.matchAll(WRITTEN_CHARACTER)) {
      if (groups!.property) {
        properties.add(`\\${groups!.property}`)
        continue
      }
      const point = writtenPoint(groups!)
      points.add(point)
      if (point < LAST_CODE_POINT) points.add(point + 1)
    }
  }
  if (properties.size > MAX_PROPERTIES) throw new AnalysisLimitError()
  let built: string | undefined
  const characters = () => (built ??= everyCharacter())
  for (const property of properties) {
    for (const start of propertyRunStarts(property, characters)) points.add(start)
  }
  return [...points].map((point) => String.fromCodePoint(point))
}

type Weights = Map<number, number>

function add(target: Weights, source: Weights, factor = 1): void {
  if (factor === 0) return
  for (const [position, weight] of source) target.set(position, (target.get(position) ?? 0) + weight * factor)
}

interface Fragment {
  readonly first: Weights
  readonly last: Weights
  readonly empty: number
  readonly steps: number
  readonly certain: ReadonlySet<number>
  readonly certainlyEmpty: boolean
}

const NOTHING: Fragment = {
  first: new Map(),
  last: new Map(),
  empty: 1,
  steps: 0,
  certain: new Set(),
  certainlyEmpty: true,
}

interface Position {
  readonly source: string
  readonly count: number
  readonly isExact: boolean
  readonly moves: Weights
  steps: number
}

interface Automaton {
  readonly positions: Position[]
  readonly start: Fragment
}

function buildAutomaton(root: Node, longestRepeat: number, budget: Budget): Automaton {
  const positions: Position[] = []

  const link = (from: Fragment, to: Fragment): void => {
    budget.spend(20 * from.last.size * (to.first.size + 1))
    for (const [position, weight] of from.last) {
      add(positions[position]!.moves, to.first, weight)
      positions[position]!.steps += weight * to.steps
    }
  }

  const append = (left: Fragment, right: Fragment): Fragment => {
    link(left, right)
    const first = new Map(left.first)
    add(first, right.first, left.empty)
    const last = new Map(right.last)
    add(last, left.last, right.empty)
    return {
      first,
      last,
      empty: left.empty * right.empty,
      steps: left.steps + left.empty * right.steps,
      certain: right.certainlyEmpty ? new Set([...left.certain, ...right.certain]) : right.certain,
      certainlyEmpty: left.certainlyEmpty && right.certainlyEmpty,
    }
  }

  const optional = (body: Fragment): Fragment => ({
    ...body,
    empty: body.empty + 1,
    steps: body.steps + 1,
    certainlyEmpty: true,
  })

  const loop = (body: Fragment): Fragment => {
    link(body, body)
    const again = 1 + body.empty
    const first: Weights = new Map()
    add(first, body.first, again)
    const last: Weights = new Map()
    add(last, body.last, again)
    return { ...body, first, last, empty: body.empty * again, steps: (body.steps + 1) * again }
  }

  const position = (source: string, count = 1, isExact = true): Fragment => {
    const index = positions.length
    if (index === MAX_POSITIONS) throw new AnalysisLimitError()
    positions.push({ source, count, isExact, moves: new Map(), steps: 0 })
    const only = new Map([[index, 1]])
    return { first: only, last: only, empty: 0, steps: 0, certain: new Set([index]), certainlyEmpty: false }
  }

  const longRun = (source: string, min: number, max: number): Fragment => {
    if (min === max) return position(source, max)
    const rest = max === Infinity ? loop(position(source)) : position(source, max - Math.max(min, 1) + 1, false)
    if (min === 0) return optional(rest)
    return min === 1 ? rest : append(position(source, min - 1), rest)
  }

  const repeat = ({ body, min, max }: Extract<Node, { kind: 'repeat' }>): Fragment => {
    if (body.kind === 'char' && (max === Infinity ? min : max) > SHORT_REPEAT) return longRun(body.source, min, max)
    const pass = (): Fragment => {
      const once = build(body)
      return body.kind === 'char' ? once : { ...once, steps: once.steps + GROUP_PASS_STEPS }
    }
    const isShort = max === Infinity ? min <= longestRepeat : max <= longestRepeat
    let written = min
    let tail: Fragment = NOTHING
    if (max === Infinity || !isShort) {
      if (!isShort && !canMatchNothing(body)) written = Math.min(min, 1)
      tail = loop(pass())
      if (written === 0) tail = optional(tail)
      else written--
    } else {
      for (let count = max; count > min; count--) tail = optional(append(pass(), tail))
    }
    for (; written > 0; written--) tail = append(pass(), tail)
    return tail
  }

  const build = (node: Node): Fragment => {
    budget.spend(50)
    switch (node.kind) {
      case 'char':
        return position(node.source)
      case 'start':
      case 'assertion':
        return { ...NOTHING, steps: 1, certainlyEmpty: false }
      case 'lookahead': {
        const body = build(node.body)
        for (const [index, weight] of body.last) positions[index]!.steps += weight
        return { ...NOTHING, first: body.first, steps: body.steps + body.empty, certainlyEmpty: false }
      }
      case 'sequence':
        return node.items.map(build).reduce(append, NOTHING)
      case 'choice': {
        const first: Weights = new Map()
        const last: Weights = new Map()
        const certain = new Set<number>()
        let [empty, steps, certainlyEmpty] = [0, 0, false]
        for (const option of node.options.map(build)) {
          add(first, option.first)
          add(last, option.last)
          for (const index of option.certain) certain.add(index)
          empty += option.empty
          steps += option.steps + 1
          certainlyEmpty ||= option.certainlyEmpty
        }
        return { first, last, empty, steps, certain, certainlyEmpty }
      }
      case 'repeat':
        return repeat(node)
    }
  }

  const start = build(root)
  return { positions, start }
}

function canMatchNothing(node: Node): boolean {
  switch (node.kind) {
    case 'char':
      return false
    case 'sequence':
      return node.items.every(canMatchNothing)
    case 'choice':
      return node.options.some(canMatchNothing)
    case 'repeat':
      return node.min === 0 || canMatchNothing(node.body)
    default:
      return true
  }
}

function characterKinds(positions: readonly Position[], budget: Budget): boolean[][] {
  const sources = new Map<string, number>()
  for (const { source } of positions) if (!sources.has(source)) sources.set(source, sources.size)
  const texts = witnesses(new Set(sources.keys()))
  budget.spend(10 * texts.length * sources.size)
  const atoms = [...sources.keys()].map((source) => new RegExp(source, 'u'))
  const kinds = new Set<string>()
  for (const text of texts) kinds.add(atoms.map((atom) => (atom.test(text) ? '1' : '0')).join(''))
  budget.spend(kinds.size * positions.length)
  return [...kinds]
    .filter((kind) => kind.includes('1'))
    .map((kind) => positions.map(({ source }) => kind[sources.get(source)!] === '1'))
}

function groupsReachedTogether({ positions, start }: Automaton, budget: Budget): number[][] {
  const kinds = characterKinds(positions, budget)
  const size = positions.length
  const kindsOf = positions.map((_, position) => kinds.flatMap((kind, index) => (kind[position] ? [index] : [])))
  const together = positions.map(() => new Set<number>())
  const queue: [number, number][] = []
  const overlap = (left: number, right: number): boolean => {
    budget.spend(kindsOf[left]!.length)
    return kindsOf[left]!.some((kind) => kinds[kind]![right])
  }
  const visit = (lefts: Iterable<number>, rights: readonly number[]): void => {
    for (const left of lefts) {
      budget.spend(5 * rights.length)
      for (const right of rights) {
        if (together[left]!.has(right) || !overlap(left, right)) continue
        together[left]!.add(right)
        together[right]!.add(left)
        queue.push([left, right])
      }
    }
  }
  const next = positions.map(({ moves, count }, position) =>
    count > 1 ? [position, ...moves.keys()] : [...moves.keys()],
  )
  visit(start.first.keys(), [...start.first.keys()])
  for (let index = 0; index < queue.length; index++) {
    const [left, right] = queue[index]!
    visit(next[left]!, next[right]!)
  }

  const groups = new Map<string, number[]>()
  for (let position = 0; position < size; position++) {
    const others = [...together[position]!].sort((left, right) => left - right)
    for (const kind of kindsOf[position]!) {
      budget.spend(10 * others.length)
      const group = others.filter((other) => kinds[kind]![other])
      if (group.length > 0) groups.set(group.join(), group)
    }
  }
  return [...groups.values()]
}

interface Cost {
  readonly interpreted: number
  readonly longest: number
}

const isAffordable = ({ interpreted, longest }: Cost) => interpreted <= MAX_INTERPRETED_STEPS && longest <= MAX_STEPS

class RunPaths {
  private readonly joined: Float64Array
  private readonly alone: Float64Array
  private sum = 0
  private readonly highest: number[] = []
  private oldest = 0

  constructor(
    private readonly size: number,
    private readonly isExact: boolean,
  ) {
    this.joined = new Float64Array(size)
    this.alone = new Float64Array(size)
  }

  arrive(length: number, joined: number, alone: number): void {
    const slot = length % this.size
    this.sum += joined - this.joined[slot]!
    this.joined[slot] = joined
    if (this.highest[this.oldest]! <= length - this.size) this.oldest++
    this.alone[slot] = alone
    while (this.highest.length > this.oldest && this.alone[this.highest.at(-1)! % this.size]! <= alone) {
      this.highest.pop()
    }
    this.highest.push(length)
  }

  get inside(): number {
    return this.sum + this.alone[this.highest[this.oldest]! % this.size]!
  }

  leaving(length: number): number {
    if (!this.isExact) return this.inside
    const first = (length + 1) % this.size
    return Math.max(this.joined[first]!, this.alone[first]!)
  }
}

function costFrom(
  first: Weights,
  steps: number,
  everywhere: boolean,
  { positions }: Automaton,
  groups: readonly number[][],
  ends: ReadonlySet<number>,
  budget: Budget,
): Cost {
  const size = positions.length
  const joining = new Float64Array(size)
  const alone = new Float64Array(size)
  for (const [position, weight] of first) alone[position] = weight
  const inside = new Float64Array(size)
  const leaving = new Float64Array(size)
  const reaching = new Float64Array(size)
  const runs = positions.map(({ count, isExact }) => {
    if (count === 1) return undefined
    const size = Math.min(count, MAX_PATTERN_INPUT_LENGTH)
    budget.spend(4 * size)
    return new RunPaths(size, isExact)
  })
  const isOver = positions.map(({ count, isExact }, position) => ends.has(position) && (count === 1 || !isExact))
  const onLeaving = positions.map(
    ({ moves, steps: silent }) => silent + [...moves.values()].reduce((sum, weight) => sum + weight, 0),
  )
  const targets = positions.map(({ moves }) => [...moves.keys()])
  const weights = positions.map(({ moves }) => [...moves.values()])
  budget.spend(groups.length * size)
  const members = groups.map((group) => {
    const isMember = new Uint8Array(size)
    for (const position of group) isMember[position] = 1
    return isMember
  })

  let cost = steps + [...first.values()].reduce((sum, weight) => sum + weight, 0)
  let sum = cost
  let interpreted = 0
  let seen: { leaving: Float64Array; cost: number; length: number } | undefined

  for (let length = 1; length <= MAX_PATTERN_INPUT_LENGTH; length++) {
    budget.spend(4 * size)
    let isAlive = false
    let isSettled = true
    for (let position = 0; position < size; position++) {
      if (!isOver[position]) {
        const run = runs[position]
        if (run) {
          run.arrive(length, joining[position]!, alone[position]!)
          inside[position] = run.inside
          leaving[position] = ends.has(position) ? 0 : run.leaving(length)
          if (inside[position] !== 0) isSettled = false
        } else {
          inside[position] = leaving[position] = Math.max(joining[position]!, alone[position]!)
        }
        if (inside[position] !== 0) isAlive = true
      }
      joining[position] = alone[position] = 0
    }

    let worst = 0
    if (isAlive) {
      for (let index = 0; index < groups.length; index++) {
        const group = groups[index]!
        const isMember = members[index]!
        let step = 0
        budget.spend(group.length)
        for (const position of group) {
          if (runs[position]) step += inside[position]!
          const paths = leaving[position]!
          if (paths === 0) continue
          step += paths * onLeaving[position]!
          const reached = targets[position]!
          budget.spend(2 * reached.length)
          for (let move = 0; move < reached.length; move++) {
            reaching[reached[move]!]! += paths * weights[position]![move]!
          }
        }
        worst = Math.max(worst, step)
        for (const position of group) {
          if (leaving[position] === 0) continue
          for (const target of targets[position]!) {
            const arriving = isMember[target] ? joining : alone
            if (reaching[target]! > arriving[target]!) arriving[target] = reaching[target]!
            reaching[target] = 0
          }
        }
      }
    }
    cost += worst
    sum += everywhere ? cost : worst
    if (length <= INTERPRETED_LENGTH) interpreted = sum
    if (interpreted > MAX_INTERPRETED_STEPS || sum > MAX_STEPS) return { interpreted, longest: sum }

    const isRepeated = !isAlive || (isSettled && seen !== undefined && sameNumbers(leaving, seen.leaving))
    if (isRepeated) {
      const grown = isAlive ? cost - seen!.cost : 0
      const rate = isAlive ? grown / (length - seen!.length) : 0
      const after = (end: number) => {
        const left = Math.max(0, end - length)
        return sum + grown + (everywhere ? (cost + grown) * left + (rate * left * (left + 1)) / 2 : rate * left)
      }
      return {
        interpreted: length < INTERPRETED_LENGTH ? after(INTERPRETED_LENGTH) : interpreted,
        longest: after(MAX_PATTERN_INPUT_LENGTH),
      }
    }
    if (!seen || length >= 2 * seen.length) seen = isSettled ? { leaving: leaving.slice(), cost, length } : undefined
  }
  return { interpreted, longest: sum }
}

function sameNumbers(left: Float64Array, right: Float64Array): boolean {
  for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return false
  return true
}

function patternCost(root: Node, longestRepeat: number, budget: Budget): Cost {
  const automaton = buildAutomaton(root, longestRepeat, budget)
  const { positions, start } = automaton
  const groups = groupsReachedTogether(automaton, budget)
  const everywhere = !isAnchored(root) && !start.certainlyEmpty
  const search = costFrom(start.first, start.steps, everywhere, automaton, groups, start.certain, budget)
  if (start.certain.size === 0 || !isAffordable(search)) return search

  const onward: Weights = new Map()
  let steps = 1
  for (const index of start.certain) {
    const position = positions[index]!
    steps = Math.max(steps, position.steps + 1)
    for (const [target, weight] of position.moves) onward.set(target, Math.max(onward.get(target) ?? 0, weight))
  }
  const rest = costFrom(onward, steps, true, automaton, groups, start.certain, budget)
  return { interpreted: search.interpreted + rest.interpreted, longest: search.longest + rest.longest }
}

/** Whether the cost of a pattern is bounded, or unknown when the pattern is too complex to tell. */
export type PatternCost = 'bounded' | 'unbounded' | 'unknown'

/**
 * Whether a pattern matches any text of up to `MAX_PATTERN_INPUT_LENGTH`
 * characters in a bounded time, whatever the text holds. The pattern must
 * compile with the `u` flag.
 *
 * @throws UnboundedSyntaxError for syntax whose cost cannot be bounded
 */
export function readPatternCost(pattern: string): PatternCost {
  const root = parsePattern(pattern)
  for (const longestRepeat of [MAX_POSITIONS, SHORT_REPEAT]) {
    try {
      if (isAffordable(patternCost(root, longestRepeat, new Budget()))) return 'bounded'
      return longestRepeat === MAX_POSITIONS ? 'unbounded' : 'unknown'
    } catch (error) {
      if (!(error instanceof AnalysisLimitError)) throw error
    }
  }
  return 'unknown'
}
