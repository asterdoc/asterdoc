import { describe, expect, it, vi } from 'vitest'
import { PdfModel } from '@asterdoc/render/pdf'
import { ASTERDOC_SCHEMA_URL, toJsonPointer, validate, validateLayers, type Form } from '@/index'

const encoder = new TextEncoder()

function fieldsPdf(names: string[], width: (index: number) => number = () => 60): Uint8Array {
  const refs = names.map((_, index) => `${index + 4} 0 R`).join(' ')
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${refs}] /DA (/Helv 0 Tf 0 g) >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [${refs}] >>`,
    ...names.map(
      (name, index) =>
        `<< /FT /Tx /T (${name}) /Subtype /Widget /Rect [20 700 ${20 + width(index)} 714] /P 3 0 R /DA (/Helv 10 Tf 0 g) >>`,
    ),
  ]
  let text = '%PDF-1.5\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(text.length)
    text += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = text.length
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return encoder.encode(text)
}

describe('non-short-circuiting validation', () => {
  it('collects def, inline template, mask default, ownership, PDF binding path, and layer reference errors in one validate() run', () => {
    const broken: Form = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'form',
      name: 'multi-error',
      version: '1.0.0',
      title: 'Multi Error',
      defs: {
        badDef: { type: 'boolean', value: 'fields.nonexistentField' },
      },
      fields: {
        code: { type: 'text', label: 'Code', mask: '##-##', default: 'BAD' },
        owned: { type: 'text', label: 'Owned', filledBy: 'ghostRole' },
      },
      layers: {
        md: { kind: 'inline', mimeType: 'text/markdown', text: '{{fields.missingInTemplate}}' },
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: { box1: 'fields.missingBindingTarget' },
        },
      },
      defaultLayer: 'missingLayer',
    }

    const result = validate(broken)
    expect(result.issues).toBeDefined()
    const pointers = (result.issues ?? []).map((issue) =>
      toJsonPointer(
        (issue.path ?? []).map((s) => (typeof s === 'object' && s !== null && 'key' in s ? String(s.key) : String(s))),
      ),
    )

    expect(pointers).toContain('/defs/badDef/value')
    expect(pointers).toContain('/layers/md/text')
    expect(pointers).toContain('/fields/owned/filledBy')
    expect(pointers).toContain('/fields/code/default')
    expect(pointers).toContain('/layers/pdf/bindings/box1')
    expect(pointers).toContain('/defaultLayer')

    const single = validate(broken, { collectAllErrors: false })
    expect(single.issues).toHaveLength(1)
  })

  it('reports both a def error and an unknown PDF AcroForm key in one validateLayers() run', async () => {
    const pdf = fieldsPdf(['realBox'])
    const form: Form = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'form',
      name: 'def-and-acro',
      version: '1.0.0',
      title: 'Def and Acro',
      defs: {
        badDef: { type: 'boolean', value: 'fields.noSuchField' },
      },
      fields: {
        firstName: { type: 'text', label: 'First Name', maxLength: 10 },
      },
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: {
            nonExistentAcroField: 'firstName',
          },
        },
      },
      defaultLayer: 'pdf',
    }

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    expect(result.issues).toBeDefined()
    const pointers = (result.issues ?? []).map((issue) => toJsonPointer((issue.path ?? []).map((s) => String(s))))
    expect(pointers).toContain('/defs/badDef/value')
    expect(pointers).toContain('/layers/pdf/bindings/nonExistentAcroField')
  })
})

describe('fixed validation error paths', () => {
  it('pinpoints exact field default paths for default visibility cycles', () => {
    const cyclic: Form = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'form',
      name: 'cyclic',
      version: '1.0.0',
      title: 'Cyclic',
      fields: {
        left: { type: 'text', default: 'L', visible: 'fields.right == null' },
        right: { type: 'text', default: 'R', visible: 'fields.left == null' },
        box: {
          type: 'fieldset',
          visible: 'fields.box.flag != true',
          fields: {
            flag: { type: 'boolean', default: true },
          },
        },
      },
    }

    const result = validate(cyclic)
    const paths = (result.issues ?? []).map((issue) => issue.path)
    expect(paths).toContainEqual(['fields', 'left', 'default'])
    expect(paths).toContainEqual(['fields', 'right', 'default'])
    expect(paths).toContainEqual(['fields', 'box', 'fields', 'flag', 'default'])
  })

  it('emits valid artifact definition paths in validateLayers noValueIssues', async () => {
    const pdf = fieldsPdf(['city', 'note'], () => 40)
    const form: Form = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'form',
      name: 'defaults-paths',
      version: '1.0.0',
      title: 'Defaults Paths',
      fields: {
        city: { type: 'text', label: 'City', maxLength: 12, default: 'Zażółć' },
        office: {
          type: 'fieldset',
          label: 'Office',
          fields: {
            note: { type: 'text', label: 'Note', maxLength: 12, default: 'WWWWWWWWWWWW' },
          },
        },
      },
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: { city: 'city', note: 'office.note' },
        },
      },
      defaultLayer: 'pdf',
    }

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    const noValPaths = (result.issues ?? [])
      .filter((issue) => issue.message.includes('with no values given'))
      .map((issue) => issue.path)
    expect(noValPaths).toContainEqual(['fields', 'city', 'default'])
    expect(noValPaths).toContainEqual(['fields', 'office', 'fields', 'note', 'default'])
  })

  it('handles bindingsFrom and implicit bindings cleanly in pdf-layers, validate-layers, and value-formats', async () => {
    const pdf = fieldsPdf(['personName', 'narrowBox'], (index) => (index === 0 ? 120 : 20))
    const form: Form = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'form',
      name: 'reused-bindings',
      version: '1.0.0',
      title: 'Reused Bindings',
      fields: {
        personName: { type: 'person', label: 'Person' },
        narrowBox: { type: 'text', label: 'Narrow', maxLength: 20 },
      },
      layers: {
        primary: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: {
            personName: { path: 'personName', format: { person: { order: 'family-first' } } },
            narrowBox: 'narrowBox',
          },
        },
        reused: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindingsFrom: 'primary',
        },
        implicit: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
        },
      },
    }

    const result = await validateLayers(form, { resolver: { read: async () => pdf } })
    const allPaths = [...(result.issues ?? []), ...(result.warnings ?? [])].map((issue) => issue.path)

    expect(allPaths).toContainEqual(['layers', 'primary', 'bindings', 'narrowBox'])
    expect(allPaths).toContainEqual(['layers', 'reused', 'bindingsFrom'])
    expect(allPaths).toContainEqual(['layers', 'implicit'])
    expect(allPaths).not.toContainEqual(['layers', 'reused', 'bindings', 'narrowBox'])
    expect(allPaths).not.toContainEqual(['layers', 'reused', 'bindings', 'personName'])
    expect(allPaths).not.toContainEqual(['layers', 'implicit', 'bindings', 'narrowBox'])
  })
})

describe('PdfModel.load deduplication in validateLayers', () => {
  it('invokes PdfModel.load only once per PDF file across inspect, fit, print profile, and tests', async () => {
    const pdf = fieldsPdf(['name', 'city'], () => 200)
    const form: Form = {
      $schema: ASTERDOC_SCHEMA_URL,
      kind: 'form',
      name: 'single-load',
      version: '1.0.0',
      title: 'Single Load',
      fields: {
        name: { type: 'text', label: 'Name', maxLength: 10, required: true },
        city: { type: 'text', label: 'City', maxLength: 10, default: 'Lyon' },
      },
      layers: {
        pdf: {
          kind: 'file',
          mimeType: 'application/pdf',
          path: 'form.pdf',
          bindings: { name: 'name', city: 'city' },
        },
      },
      defaultLayer: 'pdf',
      tests: [{ name: 'valid', input: { fields: { name: 'Ada' } }, expect: { valid: true } }],
    }

    const spy = vi.spyOn(PdfModel, 'load')
    try {
      const result = await validateLayers(form, {
        resolver: { read: async () => pdf },
        includeTests: true,
      })
      expect(result.issues).toBeUndefined()
      expect(result.testReport?.passed).toBe(true)
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })
})
