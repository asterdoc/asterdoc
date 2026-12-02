/**
 * The font and image bytes the PDF render needs, read from disk.
 *
 * The PDF embeds the exact application font resources recorded by the preview
 * or supplied by a headless caller.
 *
 * Node only. The browser cannot read these paths, which is why they live in
 * `@asterdoc/react-pdf` rather than the browser-safe `@asterdoc/react`.
 */

import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FontLoader } from 'takumi-pdf'

const require = createRequire(import.meta.url)

/**
 * One font file, named the way each engine keys a face.
 *
 * An engine that registers faces by name takes `name` and `family`; an engine
 * that is given a stylesheet takes `family`, `weight` and `unicodeRange`. Both
 * read the same `path`, which is the invariant this package is built on: the PDF
 * embeds the file the preview loads.
 */
export interface PdfFontFile {
  /** Registry name, for an engine that keys a face by name rather than family. */
  name: string
  /** The CSS family the face belongs to. Every face here is one family. */
  family: string
  /** Absolute path to the file on disk. */
  path: string
  /** The weights the face carries, in CSS `font-weight` syntax. */
  weight: string
  /** The codepoints the face covers, in CSS `unicode-range` syntax. */
  unicodeRange?: string
  /** Face style, in CSS `font-style` syntax. */
  style?: string
  /** Stable identity of the exact bytes embedded by the renderer. */
  identity?: string
  /** Exact bytes, retained when the source is not a local file. */
  data?: Uint8Array
  /** CSS font source format, when known. */
  format?: string
}

/** One application-owned face made available to a headless PDF render. */
export interface PdfFontResource {
  family: string
  /** A local path, package specifier, file URL, or reachable HTTP(S) URL. */
  source: string
  weight?: string
  style?: string
  unicodeRange?: string
  /** Optional expected SHA-256 hex digest. */
  integrity?: string
  format?: string
}

export class FontResourceError extends Error {
  constructor(
    readonly resource: PdfFontResource,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`Could not resolve font face "${resource.family}" from ${resource.source}: ${message}`, options)
    this.name = 'FontResourceError'
  }
}

const resolvedResources = new Map<string, Promise<PdfFontFile>>()

export interface ResolveFontResourceOptions {
  /** Directory package specifiers and relative paths resolve from. */
  resolveFrom?: string
}

function resourcePath(source: string, resolveFrom: string): string | undefined {
  if (source.startsWith('data:')) return undefined
  if (source.startsWith('file:')) return fileURLToPath(source)
  if (source.startsWith('http://') || source.startsWith('https://')) return undefined
  if (source.startsWith('.') || isAbsolute(source)) return resolve(resolveFrom, source)
  return createRequire(join(resolveFrom, 'asterdoc-font-resolver.cjs')).resolve(source)
}

/** Resolve and cache application font bytes, independently of their provider. */
export function resolveFontResource(
  resource: PdfFontResource,
  options: ResolveFontResourceOptions = {},
): Promise<PdfFontFile> {
  const resolveFrom = options.resolveFrom ?? process.cwd()
  const key = JSON.stringify([resource, resolveFrom])
  let pending = resolvedResources.get(key)
  if (pending === undefined) {
    pending = (async () => {
      const path = resourcePath(resource.source, resolveFrom)
      const bytes = resource.source.startsWith('data:')
        ? new Uint8Array(Buffer.from(resource.source.slice(resource.source.indexOf(',') + 1), 'base64'))
        : path === undefined
          ? new Uint8Array(
              await (async () => {
                const response = await fetch(resource.source)
                if (!response.ok) throw new Error(`HTTP ${response.status}`)
                return response.arrayBuffer()
              })(),
            )
          : new Uint8Array(await readFile(path))
      const identity = createHash('sha256').update(bytes).digest('hex')
      if (resource.integrity !== undefined && resource.integrity !== identity) {
        throw new Error(`SHA-256 integrity mismatch (expected ${resource.integrity}, received ${identity})`)
      }
      return {
        name: `${resource.family} ${identity.slice(0, 12)}`,
        family: resource.family,
        path: path ?? resource.source,
        data: bytes,
        identity,
        weight: resource.weight ?? '400',
        style: resource.style ?? 'normal',
        unicodeRange: resource.unicodeRange,
        format: resource.format,
      }
    })().catch((cause: unknown) => {
      resolvedResources.delete(key)
      throw new FontResourceError(resource, cause instanceof Error ? cause.message : String(cause), { cause })
    })
    resolvedResources.set(key, pending)
  }
  return pending
}

export function resolveFontResources(
  resources: readonly PdfFontResource[],
  options: ResolveFontResourceOptions = {},
): Promise<PdfFontFile[]> {
  return Promise.all(resources.map((resource) => resolveFontResource(resource, options)))
}

/**
 * The faces one render embeds, as the engine's own loaders.
 *
 * Built from the prepared input's file list rather than resolved again here, so
 * the two adapters cannot embed different files: one is given the list as
 * `@font-face` rules and the other as loaders, and both lists are the same list.
 * Every face is registered as a coverage subset of one logical family, so
 * `font-family: <the document's family>` reaches whichever face covers the text.
 */
export function pdfFonts(files: readonly PdfFontFile[]): Promise<FontLoader[]> {
  return Promise.all(
    files.map(async (file) => ({
      name: file.name,
      subsetOf: file.family,
      data: file.data ?? (await readFile(file.path)),
    })),
  )
}

const MARKER_FONT_FILE = '@fontsource/noto-sans-symbols-2/files/noto-sans-symbols-2-braille-400-normal.woff2'
const markerFaces = new Map<string, Promise<PdfFontFile>>()

/**
 * Internal braille coverage used only while locating flow-positioned signature
 * slots. The face takes the weight and style of the face it sits beside: a
 * browser that finds a closer weight in a family uses only that face, so a
 * braille face at another weight would hide the family's own text face.
 */
export function markerFontFile(family: string, weight = '400', style = 'normal'): Promise<PdfFontFile> {
  const key = JSON.stringify([family, weight, style])
  let pending = markerFaces.get(key)
  if (pending === undefined) {
    pending = (async () => {
      const path = require.resolve(MARKER_FONT_FILE)
      const data = new Uint8Array(await readFile(path))
      return {
        name: `${family} ${weight} ${style} signing marker`,
        family,
        path,
        data,
        identity: createHash('sha256').update(data).digest('hex'),
        weight,
        style,
        unicodeRange: 'U+2800-28FF',
        format: 'woff2',
      }
    })().catch((error: unknown) => {
      markerFaces.delete(key)
      throw error
    })
    markerFaces.set(key, pending)
  }
  return pending
}

/**
 * The family the Chromium adapter sets a document in when the render supplies
 * no face of its own: Geist, shipped in this package, so the pages do not
 * depend on the fonts of the computer that renders them.
 */
export const DEFAULT_FONT_FAMILY = 'Asterdoc Sans'

const DEFAULT_FONT_SUBSETS = [
  {
    file: 'geist-latin-wght-normal.woff2',
    unicodeRange:
      'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  },
  {
    file: 'geist-latin-ext-wght-normal.woff2',
    unicodeRange:
      'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
  },
] as const

let defaultFaces: Promise<PdfFontFile[]> | undefined

/** The faces of {@link DEFAULT_FONT_FAMILY}, read from this package's own `fonts` folder. */
export function defaultFontFiles(): Promise<PdfFontFile[]> {
  defaultFaces ??= Promise.all(
    DEFAULT_FONT_SUBSETS.map(async (subset) => {
      const path = fileURLToPath(new URL(`../fonts/${subset.file}`, import.meta.url))
      const data = new Uint8Array(await readFile(path))
      const identity = createHash('sha256').update(data).digest('hex')
      return {
        name: `${DEFAULT_FONT_FAMILY} ${identity.slice(0, 12)}`,
        family: DEFAULT_FONT_FAMILY,
        path,
        data,
        identity,
        weight: '100 900',
        style: 'normal',
        unicodeRange: subset.unicodeRange,
        format: 'woff2',
      }
    }),
  ).catch((error: unknown) => {
    defaultFaces = undefined
    throw error
  })
  return defaultFaces
}

/** An image the engine renders, keyed by the `src` the tree names. */
export interface PdfImage {
  src: string
  data: Uint8Array
}

export { imageFormat } from '@asterdoc/react'
