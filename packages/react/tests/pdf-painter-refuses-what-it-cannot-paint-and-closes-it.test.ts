// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { destroy, getDocument } = vi.hoisted(() => ({ destroy: vi.fn(async () => {}), getDocument: vi.fn() }))

vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ GlobalWorkerOptions: { workerSrc: '' }, getDocument }))

import { paintPdfPages, UnpaintablePdfError } from '../src/lib/pdf-painter'

beforeEach(() => {
  destroy.mockClear()
  getDocument.mockReset()
})

afterEach(() => vi.unstubAllGlobals())

function openWithDecoder(result: Promise<unknown> | Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => result),
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,')
  getDocument.mockImplementation((parameters) => ({
    destroy,
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({
        getViewport: () => ({ width: 10, height: 10 }),
        render: () => ({
          promise: new parameters.BinaryDataFactory({ wasmUrl: parameters.wasmUrl })
            .fetch({ kind: 'wasmUrl', filename: 'jbig2.wasm' })
            .then(
              () => {},
              () => {},
            ),
        }),
      }),
    }),
  }))
}

describe('paintPdfPages with an image that needs a decoder', () => {
  const paint = (wasmUrl?: string) => paintPdfPages(new Uint8Array([1]), { workerSrc: '/worker.mjs', wasmUrl })

  it('paints the page when the decoder loads', async () => {
    openWithDecoder(new Response(new Uint8Array([0x00, 0x61, 0x73, 0x6d])))
    await expect(paint('/wasm/')).resolves.toHaveLength(1)
  })

  it('refuses the document when no decoder URL was given', async () => {
    openWithDecoder(new Response(new Uint8Array([0x00, 0x61, 0x73, 0x6d])))
    await expect(paint()).rejects.toThrow(/no `wasmUrl` was given/)
  })

  it('refuses the document when the decoder is missing from the server', async () => {
    openWithDecoder(new Response('', { status: 404 }))
    await expect(paint('/wasm/')).rejects.toThrow(/answered 404/)
  })

  it('refuses the document when the server answers with a page instead of the decoder', async () => {
    openWithDecoder(new Response('<!doctype html>'))
    await expect(paint('/wasm/')).rejects.toThrow(/is not WebAssembly/)
  })
})

describe('paintPdfPages', () => {
  it('closes a document it read, and passes the decoder URL to pdf.js', async () => {
    getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 0 }), destroy })
    await expect(
      paintPdfPages(new Uint8Array([1]), { workerSrc: '/worker.mjs', wasmUrl: '/pdfjs/wasm/' }),
    ).resolves.toEqual([])
    expect(getDocument.mock.calls[0]![0]).toMatchObject({ wasmUrl: '/pdfjs/wasm/' })
    expect(destroy).toHaveBeenCalledTimes(1)
  })

  it('closes a document pdf.js refuses to open', async () => {
    getDocument.mockReturnValue({ promise: Promise.reject(new Error('No password given')), destroy })
    await expect(paintPdfPages(new Uint8Array([1]), { workerSrc: '/worker.mjs' })).rejects.toThrow(UnpaintablePdfError)
    expect(destroy).toHaveBeenCalledTimes(1)
  })
})
