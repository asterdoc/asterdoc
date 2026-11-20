import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ArtifactSchema, ContentRefSchema } from '../src/zod'

const FILL_SKILL = readFileSync(join(import.meta.dirname, '../../../skills/skills/asterdoc-fill/SKILL.md'), 'utf8')
const NOTES_KEY = 'agentInstructions'
const FIRST_PASS = 'asterdoc data next'

function steps(markdown: string): string {
  const start = markdown.indexOf('\n## Steps\n')
  const end = markdown.indexOf('\n## ', start + 1)
  if (start === -1) throw new Error('Missing section: Steps')
  return markdown.slice(start, end === -1 ? undefined : end)
}

function notesSentence(markdown: string): string | undefined {
  const text = steps(markdown)
  const firstPass = text.indexOf(FIRST_PASS)
  const before = firstPass === -1 ? text : text.slice(0, firstPass)
  return before.split('\n').find((line) => line.includes(`\`${NOTES_KEY}\``))
}

function contentRefKeys(): string[] {
  return ContentRefSchema.options.flatMap((option) => Object.keys(option.shape))
}

function formInstructionsBullet(markdown: string): string | undefined {
  return markdown.split('\n').find((line) => line.startsWith('- The form wins over a fact.'))
}

describe('the fill skill reads the agent notes before the first pass', () => {
  it('names the artifact key that holds the agent notes', () => {
    expect(Object.keys(ArtifactSchema.shape)).toContain(NOTES_KEY)
  })

  it('tells the filler to read the agent notes before the first asterdoc data next', () => {
    const sentence = notesSentence(FILL_SKILL)
    expect(sentence).toBeDefined()
    expect(sentence).toMatch(/\bread\b/)
  })

  it('names only content ref keys for where the notes are', () => {
    const sentence = notesSentence(FILL_SKILL)!
    const named = [...sentence.matchAll(/`([^`]+)`/g)].map((match) => match[1]!).filter((token) => token !== NOTES_KEY)
    expect(named.length).toBeGreaterThan(0)
    for (const key of named) expect(contentRefKeys()).toContain(key)
  })

  it('finds no instruction when the skill reads the notes only after the first pass', () => {
    const sentence = notesSentence(FILL_SKILL)!
    const moved = FILL_SKILL.replace(sentence, sentence.replace(/ First read .*$/, '')).replace(
      '\n## Facts\n',
      `\n${sentence}\n\n## Facts\n`,
    )
    const late = moved.replace('2. **Write the batch.**', `${sentence}\n\n2. **Write the batch.**`)
    expect(notesSentence(moved)).toBeUndefined()
    expect(notesSentence(late)).toBeUndefined()
  })

  it('counts the agent notes among the form instructions that win over a fact', () => {
    expect(formInstructionsBullet(FILL_SKILL)).toMatch(/agent notes are the form's own instructions/)
    const without = FILL_SKILL.replace(', a warning and the agent notes are', ' and a warning are')
    expect(formInstructionsBullet(without)).not.toMatch(/agent notes/)
  })
})
