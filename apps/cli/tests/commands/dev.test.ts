import { runCli as executeCliCommand } from '../setup/spawn-cli'
/**
 * `asterdoc dev` at the command line, and the pieces of its server that can be
 * tested without one.
 *
 * The conventions themselves belong to `@asterdoc/react/discovery` and are
 * tested there. What is tested here is the command around them: that it is
 * registered, that `--list` reports what the conventions found, that the
 * toolchain it borrows is reported rather than crashed into, and that the two
 * pieces which decide what the browser may read and what Tailwind may scan do
 * what they claim.
 *
 * The fixtures are directories in this package rather than temporary ones,
 * because discovery is loaded from the project being previewed and a directory
 * in `/tmp` has no `@asterdoc/react` above it.
 */

import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { createServer as createTcpServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as semver from 'semver'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { clientModule, manifestModule, previewModule, stylesheetModule } from '../../src/commands/dev/harness.js'
import { layerPresentation, unresolvedPathMessage } from '../../src/commands/dev/messages.js'
import type { DiscoveredComposition } from '../../src/commands/dev/discovery.js'
import { DEV_PEERS, MissingPeerError, missingDevPeers } from '../../src/commands/dev/peers.js'
import { projectAliases, servableRoots, serverOrigin, startDevServer } from '../../src/commands/dev/server.js'
import { NODE } from '../setup/node'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.resolve(__dirname, '../fixtures/dev')
const BUILT_CLI = path.resolve(__dirname, '../../dist/index.js')

describe('CLI dev command', () => {
  it('is listed among the commands', async () => {
    const result = await executeCliCommand(['--help'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('Preview compositions live with their sample data and a proof PDF')
  })

  it('documents what it previews', async () => {
    const result = await executeCliCommand(['dev', '--help'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('--port')
    expect(result.stdout).toContain('--list')
    expect(result.stdout).toContain('proof')
  })

  it('lists each composition with its artifact and its sample', async () => {
    const result = await executeCliCommand(['dev', path.join(FIXTURES, 'paired'), '--list'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain(
      'compositions/change-order.tsx → compositions/change-order.json (sibling) · sample export',
    )
    expect(result.stdout).toContain(
      'compositions/purchase-order.tsx → purchase-order.json#composition · compositions/purchase-order.sample.ts',
    )
  })

  it('reports the pairing as JSON', async () => {
    const result = await executeCliCommand(['dev', path.join(FIXTURES, 'paired'), '--list', '--json'])

    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual([
      {
        id: 'compositions/bad-sample',
        composition: 'compositions/bad-sample.tsx',
        artifact: {
          file: 'compositions/bad-sample.json',
          name: 'bad-sample',
          layer: null,
          matched_by: 'sibling',
        },
        sample: { from: 'composition', file: 'compositions/bad-sample.tsx' },
        problems: [],
      },
      {
        id: 'compositions/change-order',
        composition: 'compositions/change-order.tsx',
        artifact: {
          file: 'compositions/change-order.json',
          name: 'change-order',
          layer: null,
          matched_by: 'sibling',
        },
        sample: { from: 'composition', file: 'compositions/change-order.tsx' },
        problems: [],
      },
      {
        id: 'compositions/purchase-order',
        composition: 'compositions/purchase-order.tsx',
        artifact: {
          file: 'purchase-order.json',
          name: 'purchase-order',
          layer: 'composition',
          matched_by: 'layer',
        },
        sample: {
          from: 'sibling',
          file: 'compositions/purchase-order.sample.ts',
        },
        problems: [],
      },
    ])
  })

  it('names the rules when a composition has no artifact', async () => {
    const result = await executeCliCommand(['dev', path.join(FIXTURES, 'orphan'), '--list'])

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('compositions/orphan.tsx → no artifact')
    expect(result.stdout).toContain('text/tsx')
  })

  it('answers a project with no compositions rather than failing', async () => {
    const result = await executeCliCommand(['dev', path.join(FIXTURES, 'empty'), '--list', '--json'])

    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual([])
  })

  it('refuses a port that is not one, before it reads the project', async () => {
    const result = await executeCliCommand(['dev', path.join(FIXTURES, 'paired'), '--port', 'later'])

    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('--port must be a port number')
  })

  it('requires --list with --json', async () => {
    const result = await executeCliCommand(['dev', path.join(FIXTURES, 'paired'), '--json'])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('--json requires --list')
  })

  it('names the pages install before starting a project without it', async () => {
    const result = await executeCliCommand(['dev', path.join(FIXTURES, 'orphan')])
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('asterdoc add pages')
  })
})

describe('the toolchain asterdoc dev borrows', () => {
  let scratch: string

  beforeEach(async () => {
    scratch = await fs.mkdtemp(path.join(tmpdir(), 'asterdoc-dev-peers-'))
  })

  afterEach(async () => {
    await fs.rm(scratch, { recursive: true, force: true })
  })

  // Resolution itself is not asserted from inside Vitest: it sets NODE_PATH to
  // pnpm's virtual store, which makes every package resolvable from any
  // directory, so a "this project has nothing" test would pass whatever the
  // code did. What is asserted here is that resolution finds the eight where
  // they are installed, and everything about the error a project without them
  // is shown.
  it('finds every peer in a project that has them', () => {
    expect(missingDevPeers(path.resolve(__dirname, '../..'))).toEqual([])
  })

  it('asks the project for the PDF integration the preview renders through', () => {
    expect(DEV_PEERS).toContain('@asterdoc/react-pdf')
    const error = new MissingPeerError(['@asterdoc/react-pdf', 'vite'], scratch)

    // A runtime dependency, like @asterdoc/react: it is loaded, not only compiled.
    expect(error.message).toContain('npm install @asterdoc/react-pdf\n')
    expect(error.message).toContain('npm install --save-dev vite\n')
  })

  it('splits runtime packages from development ones', () => {
    const error = new MissingPeerError(['vite', '@vitejs/plugin-react', '@asterdoc/react', 'react'], scratch)

    expect(error.message).toContain('npm install --save-dev vite @vitejs/plugin-react')
    expect(error.message).toContain('npm install @asterdoc/react react')
    expect(error.message).toContain(scratch)
  })

  it('spells the install for whichever package manager left a lockfile', async () => {
    const npm = new MissingPeerError(['vite', 'react'], scratch)
    await fs.writeFile(path.join(scratch, 'yarn.lock'), '', 'utf8')
    const yarn = new MissingPeerError(['vite', 'react'], scratch)
    await fs.writeFile(path.join(scratch, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n", 'utf8')
    const pnpm = new MissingPeerError(['vite', 'react'], scratch)

    expect(npm.message).toContain('npm install --save-dev vite')
    expect(npm.message).toContain('npm install react')
    expect(yarn.message).toContain('yarn add -D vite')
    expect(yarn.message).toContain('yarn add react')
    // The first lockfile in the list wins, so a project with both reads as pnpm.
    expect(pnpm.message).toContain('pnpm add -D vite')
    expect(pnpm.message).toContain('pnpm add react')
  })

  it('names only what is missing, and only once', () => {
    const one = new MissingPeerError(['react'], scratch)

    expect(one.message).toContain('asterdoc dev needs react, and it is not installed')
    expect(one.message).not.toContain('--save-dev')
    expect(one.peers).toEqual(['react'])
  })
})

describe('what the dev server may read', () => {
  it('allows only the project root', () => {
    const root = path.join(FIXTURES, 'paired')
    expect(servableRoots(root)).toEqual([root])
  })

  it('formats IPv6 and wildcard hosts as usable URLs', () => {
    expect(serverOrigin('::1', 5180)).toBe('http://[::1]:5180')
    expect(serverOrigin('0.0.0.0', 5180)).toBe('http://127.0.0.1:5180')
    expect(serverOrigin('::', 5180)).toBe('http://127.0.0.1:5180')
  })

  it('maps tsconfig paths to Vite aliases', async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), 'asterdoc-dev-aliases-'))
    try {
      await fs.writeFile(
        path.join(root, 'tsconfig.json'),
        `{
        // The documented project alias
        "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*",], }, },
      }`,
      )
      const aliases = await projectAliases(root)
      expect(aliases).toHaveLength(1)
      expect('@/document'.replace(aliases[0]!.find, aliases[0]!.replacement)).toBe(path.join(root, 'src/document'))
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})

describe('the stylesheet the preview compiles', () => {
  it('scans project source and excludes ignored directories', () => {
    const css = stylesheetModule('/project', ['node_modules', 'dist'])
    expect(css).toContain('@source "**/*.{tsx,jsx}"')
    expect(css).toContain('@source not "node_modules"')
    expect(css).toContain('@source not "dist"')
    expect(css).toContain('@import "tailwindcss"')
    expect(css).not.toContain('@asterdoc/react/styles.css')
  })

  it('uses the project-owned Asterdoc stylesheet when present', async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), 'asterdoc-dev-styles-'))
    await fs.mkdir(path.join(root, 'styles'))
    await fs.writeFile(path.join(root, 'styles/asterdoc.css'), '@import "tailwindcss";')
    try {
      expect(stylesheetModule(root, [])).toContain('@import "./styles/asterdoc.css"')
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})

describe('the proof view', () => {
  it('asks for the PDF with the fonts the preview measured with', () => {
    const client = clientModule()
    expect(client).toContain('fetch(PDF_ROUTE')
    expect(client).toContain(
      'plan: plan ? { breaks: plan.breaks, repeats: plan.repeats, fonts: plan.fonts } : undefined',
    )
  })

  it('survives malformed hashes and keys async state by entry', () => {
    const client = clientModule()
    expect(client).toContain('try {\n    fromHash = decodeURIComponent')
    expect(client).toContain('state.entryId === entry?.id')
  })
})

describe('the layer format the preview inherits', () => {
  const format = { date: { pattern: 'MM/DD/YYYY' } }
  const entry = (layer: string | undefined, layers: Record<string, unknown> | undefined) =>
    ({
      id: 'compositions/signed',
      relative: 'compositions/signed.tsx',
      file: '/project/compositions/signed.tsx',
      samples: [],
      problems: [],
      artifact: {
        relative: 'signed.json',
        file: '/project/signed.json',
        name: 'signed',
        layer,
        artifact: { name: 'signed', layers },
      },
    }) as unknown as DiscoveredComposition

  it('is the format of the layer that names the composition', () => {
    expect(layerPresentation(entry('composition', { composition: { kind: 'file', format } }))).toEqual(format)
    expect(layerPresentation(entry('composition', { composition: { kind: 'file' } }))).toBeUndefined()
    expect(layerPresentation(entry(undefined, { composition: { kind: 'file', format } }))).toBeUndefined()
  })

  it('travels in the manifest and wraps the previewed composition', () => {
    expect(manifestModule([entry('composition', { composition: { kind: 'file', format } })])).toContain(
      `presentation: ${JSON.stringify(format)},`,
    )
    expect(manifestModule([entry('composition', {})])).toContain('presentation: null,')
    expect(clientModule()).toContain('presentation={entry.presentation}')
    expect(clientModule()).toContain('<PreviewComposition')
  })

  it('names a format fault as a format, not a missing field', () => {
    expect(unresolvedPathMessage('signed', 'format:name')).toBe(
      'The format at "name" is not valid, or sets a key that does not apply to the value it prints.',
    )
    expect(unresolvedPathMessage('signed', 'name')).toBe('The form "signed" declares no field at path "name".')
  })

  it('checks the PDF route with the layer format and element formats', async () => {
    const port = await availablePort()
    const server = await startDevServer({
      root: path.join(FIXTURES, 'layer-format'),
      host: '127.0.0.1',
      port,
      open: false,
    })
    const ask = (id: string) =>
      fetch(`${server.url}/@asterdoc/dev/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ id }),
      })
    try {
      const signed = await ask('compositions/signed')
      expect(signed.status).toBe(422)
      expect(await signed.text()).toContain('signedOn')

      const previewModule = await fetch(`${server.url}/asterdoc-dev.preview.tsx`)
      expect(previewModule.status).toBe(200)
      expect(await previewModule.text()).toContain('react-pdf/dist/formatter.js')

      const wrong = await ask('compositions/wrong-format')
      expect(wrong.status).toBe(422)
      expect(await wrong.text()).toContain('The format at \\"name\\" is not valid')
    } finally {
      await server.close()
    }
  }, 60_000)
})

describe('the on-screen preview', () => {
  const phoned = {
    name: 'preview-phone',
    fields: { phone: { type: 'phone', label: 'Phone' } },
  }
  const phoneData = { fields: { phone: { number: '+12025550123' } }, parties: {} }
  let dir: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(FIXTURES, 'preview-tmp-'))
    await fs.writeFile(path.join(dir, 'preview.tsx'), previewModule())
    await fs.writeFile(
      path.join(dir, 'phone.tsx'),
      [
        "import { Document, Field } from '@asterdoc/components'",
        'export function Styled({ artifact, data }) {',
        '  return <Document artifact={artifact} data={data}><Field path="phone" format={{ phone: { style: \'national\' } }} /></Document>',
        '}',
        'export function Plain({ artifact, data }) {',
        '  return <Document artifact={artifact} data={data}><Field path="phone" /></Document>',
        '}',
      ].join('\n'),
    )
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  async function preview(name: 'Styled' | 'Plain', presentation: unknown): Promise<string> {
    const { PreviewComposition } = await import(/* @vite-ignore */ path.join(dir, 'preview.tsx'))
    const compositions = await import(/* @vite-ignore */ path.join(dir, 'phone.tsx'))
    const { createElement } = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    return renderToStaticMarkup(
      createElement(PreviewComposition, {
        Composition: compositions[name],
        artifact: phoned,
        data: phoneData,
        presentation,
      }),
    )
  }

  it('prints a phone style with the full formatter, as the PDF route does', async () => {
    expect(await preview('Styled', null)).toContain('(202) 555-0123')
  }, 30_000)

  it('prints the layer format it is given', async () => {
    expect(await preview('Plain', { phone: { style: 'national' } })).toContain('(202) 555-0123')
    expect(await preview('Plain', null)).toContain('+12025550123')
  }, 30_000)
})

describe('the running dev server', () => {
  it('serves its page and confines the PDF route to same-origin JSON', async () => {
    const port = await availablePort()
    const server = await startDevServer({ root: path.join(FIXTURES, 'paired'), host: '127.0.0.1', port, open: false })
    try {
      expect((await fetch(server.url)).status).toBe(200)

      const hostile = await fetch(`${server.url}/@asterdoc/dev/pdf`, { method: 'POST', body: '{}' })
      expect(hostile.status).toBe(415)

      const crossOrigin = await fetch(`${server.url}/@asterdoc/dev/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.invalid' },
        body: '{}',
      })
      expect(crossOrigin.status).toBe(403)

      const remoteFont = await fetch(`${server.url}/@asterdoc/dev/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({
          id: 'compositions/change-order',
          plan: {
            breaks: [],
            repeats: [],
            fonts: {
              identity: 'x',
              css: '',
              resources: [{ family: 'Remote', source: 'https://attacker.invalid/font.woff2', integrity: 'x' }],
            },
          },
        }),
      })
      expect(remoteFont.status).toBe(403)

      const finding = await fetch(`${server.url}/@asterdoc/dev/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ id: 'missing' }),
      })
      expect(finding.status).toBe(422)

      const badSample = await fetch(`${server.url}/@asterdoc/dev/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ id: 'compositions/bad-sample' }),
      })
      expect(badSample.status).toBe(500)

      const pdf = await fetch(`${server.url}/@asterdoc/dev/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: server.url },
        body: JSON.stringify({ id: 'compositions/change-order' }),
      })
      expect(pdf.status).toBe(200)
      expect(pdf.headers.get('content-type')).toBe('application/pdf')
    } finally {
      await server.close()
    }
  }, 30_000)

  it('refreshes a composition in place with the React plugin it declares', async () => {
    const manifest = JSON.parse(await fs.readFile(path.resolve(__dirname, '../../package.json'), 'utf8'))
    const range = manifest.peerDependencies['@vitejs/plugin-react']
    for (const version of ['4.7.0', '5.2.0', '6.3.1']) expect(semver.satisfies(version, range)).toBe(true)
    for (const version of ['3.1.0', '7.0.0']) expect(semver.satisfies(version, range)).toBe(false)

    const plugin = JSON.parse(
      await fs.readFile(path.resolve(__dirname, '../../node_modules/@vitejs/plugin-react/package.json'), 'utf8'),
    )
    expect(semver.satisfies(plugin.version, range)).toBe(true)

    const port = await availablePort()
    const server = await startDevServer({
      root: path.join(FIXTURES, 'layer-format'),
      host: '127.0.0.1',
      port,
      open: false,
    })
    try {
      const page = await (await fetch(server.url)).text()
      expect(page).toContain('/@react-refresh')
      expect(page).toContain('$RefreshReg$')

      expect((await fetch(`${server.url}/@react-refresh`)).status).toBe(200)

      const composition = await fetch(`${server.url}/compositions/signed.tsx`)
      expect(composition.status).toBe(200)
      const code = await composition.text()
      expect(code).toContain('$RefreshReg$(')
      expect(code).toContain('import.meta.hot.accept')
      expect(code).not.toContain('<Document')
    } finally {
      await server.close()
    }
  }, 30_000)

  it.skipIf(process.platform === 'win32')(
    'ends with exit code 0 when an interrupt signal follows a page request',
    async () => {
      const port = await availablePort()
      const child = spawn(NODE, [BUILT_CLI, 'dev', path.join(FIXTURES, 'paired'), '--port', String(port)], {
        env: { ...process.env, ASTERDOC_NO_UPDATE_CHECK: '1', ASTERDOC_TELEMETRY_DISABLED: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        stdout += chunk
      })
      child.stderr.resume()
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
        child.on('exit', (code, signal) => resolve({ code, signal }))
      })

      try {
        await vi.waitFor(() => expect(stdout).toContain(`http://127.0.0.1:${port}`), { timeout: 20_000, interval: 100 })
        expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200)

        child.kill('SIGINT')

        const stillRunning = new Promise<string>((resolve) =>
          setTimeout(() => resolve('still running after 10 s'), 10_000),
        )
        expect(await Promise.race([exited, stillRunning])).toEqual({ code: 0, signal: null })
      } finally {
        child.kill('SIGKILL')
      }
    },
    40_000,
  )
})

async function availablePort(): Promise<number> {
  const server = createTcpServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Could not reserve a test port')
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  return address.port
}
