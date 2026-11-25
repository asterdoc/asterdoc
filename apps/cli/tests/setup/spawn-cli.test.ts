import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { ASTERDOC_SCHEMA_URL } from '@asterdoc/schemas'
import { promptReplies, runCli } from './spawn-cli'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const packageVersion = (JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as { version: string })
  .version

let root: string

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'asterdoc-cli-spawn-'))
  await writeFile(
    path.join(root, 'form.json'),
    JSON.stringify({
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'form',
      name: 'spawn-replies',
      version: '1.0.0',
      title: 'Replies',
      fields: {
        first: { type: 'text', label: 'First answer' },
        second: { type: 'text', label: 'Second answer' },
      },
    }),
  )
})

afterAll(() => rm(root, { recursive: true, force: true }))

describe('shared CLI spawn helper', () => {
  it('runs the built entrypoint by default', async () => {
    await expect(runCli(['--version'])).resolves.toMatchObject({ stdout: `${packageVersion}\n`, exitCode: 0 })
  })

  it('writes each reply after its prompt shows, in order', async () => {
    const result = await runCli(['data', 'fill', 'form.json', '--out', 'replies.json'], {
      cwd: root,
      input: [
        { prompt: 'First answer', reply: 'one\r' },
        { prompt: 'Second answer', reply: 'two\r' },
      ],
    })
    expect(result.exitCode, result.stdout + result.stderr).toBe(0)
    const output = JSON.parse(await readFile(path.join(root, 'replies.json'), 'utf8'))
    expect(output.fields).toEqual({ first: 'one', second: 'two' })
  }, 30_000)

  it('fails naming the prompt when the command exits before it shows', async () => {
    await expect(
      runCli(['data', 'fill', 'form.json', '--out', 'never.json'], {
        cwd: root,
        input: [
          { prompt: 'First answer', reply: '\r' },
          { prompt: 'Second answer', reply: '\r' },
          { prompt: 'Third answer', reply: '\r' },
        ],
      }),
    ).rejects.toThrow('Command exited before the prompt "Third answer" showed')
  }, 30_000)

  it('fails naming the prompt when its own timeout passes before the prompt shows', async () => {
    await expect(
      runCli(['data', 'fill', 'form.json', '--out', 'timeout.json'], {
        cwd: root,
        timeout: 1_000,
        input: [{ prompt: 'Never shown', reply: '\r' }],
      }),
    ).rejects.toThrow('Command timed out after 1000ms, waiting for the prompt "Never shown"')
  })

  it('fails naming the prompt when the command closes its input before the reply is written', async () => {
    await expect(
      runCli([], {
        nodeArgs: ['-e', "require('node:fs').closeSync(0); console.log('Ready?'); setTimeout(() => {}, 5000)"],
        input: [{ prompt: 'Ready?', reply: 'yes\r' }],
      }),
    ).rejects.toThrow('Could not write the input to the prompt "Ready?"')
  })

  describe('a command its test leaves running', () => {
    let left: Promise<unknown> | undefined
    let errors: string[] = []

    it.fails('fails the test', () => {
      onTestFinished(({ task }) => {
        errors = (task.result.errors ?? []).map((error) => (error instanceof Error ? error.message : String(error)))
      })
      left = runCli(['data', 'fill', 'form.json', '--out', 'left.json'], {
        cwd: root,
        input: [{ prompt: 'Never shown', reply: '\r' }],
      })
      left.catch(() => {})
    })

    it('was stopped at the end of that test, which names the prompt it waited for', async () => {
      const message = 'The test ended while the command still ran, waiting for the prompt "Never shown"'
      expect(errors).toEqual([message])
      await expect(left).rejects.toThrow(message)
    })
  })

  it('turns telemetry off for the spawned CLI unless a test turns it on', async () => {
    const printSetting = ['--print', 'process.env.ASTERDOC_TELEMETRY_DISABLED ?? "unset"']
    await expect(runCli([], { nodeArgs: printSetting })).resolves.toMatchObject({ stdout: '1\n' })
    await expect(
      runCli([], { nodeArgs: printSetting, env: { ASTERDOC_TELEMETRY_DISABLED: undefined } }),
    ).resolves.toMatchObject({ stdout: 'unset\n' })
  })
})

describe('prompt replies', () => {
  it('gives no reply before its prompt shows, then each reply once', () => {
    const replies = promptReplies([
      { prompt: 'First answer', reply: '1' },
      { prompt: 'Second answer', reply: '2' },
    ])
    expect(replies.take('Loading')).toBeUndefined()
    expect(replies.take('Loading\n? First answer')).toBe('1')
    expect(replies.take('Loading\n? First answer')).toBeUndefined()
    expect(replies.take('Loading\n? First answer\n? Second answer')).toBe('2')
    expect(replies.next).toBeUndefined()
  })

  it('reads a prompt with the same text again only from output after the last reply', () => {
    const replies = promptReplies([
      { prompt: 'Answer', reply: 'one' },
      { prompt: 'Answer', reply: 'two' },
    ])
    expect(replies.take('Form\n? Answer')).toBe('one')
    expect(replies.take('Form\n? Answer')).toBeUndefined()
    expect(replies.take('Form\n? Answer\n? Answer')).toBe('two')
  })

  it('waits past the echo of the answered prompt for the line that confirms it', () => {
    const replies = promptReplies([
      { prompt: 'Answer', reply: 'one\r' },
      { prompt: 'Answer', reply: 'two\r' },
    ])
    let stdout = '\u001b[2K\u001b[1G? Answer › '
    expect(replies.take(stdout)).toBe('one\r')
    stdout += '\u001b[2K\u001b[1G? Answer › o'
    expect(replies.take(stdout)).toBeUndefined()
    stdout += '\u001b[2K\u001b[1G✔ Answer … one\n'
    expect(replies.take(stdout)).toBeUndefined()
    stdout += '\u001b[2K\u001b[1G? Answer › '
    expect(replies.take(stdout)).toBe('two\r')
  })

  it('matches a prompt whose text the output styles with ANSI codes', () => {
    const replies = promptReplies([{ prompt: 'First answer', reply: '1' }])
    expect(replies.take('\u001b[36m?\u001b[39m First \u001b[1manswer\u001b[22m ›')).toBe('1')
  })

  it('finds a prompt right after output that ended inside an ANSI sequence', () => {
    const replies = promptReplies([
      { prompt: 'First answer', reply: '1' },
      { prompt: 'Second answer', reply: '2' },
    ])
    expect(replies.take('? First answer\u001b[')).toBe('1')
    expect(replies.take('? First answer\u001b[2K\nSecond answer')).toBe('2')
  })
})
