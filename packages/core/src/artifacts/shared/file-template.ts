import type { BinaryContent, Checklist, Document, Form, Layer } from '@asterdoc/types'
import { checkDocxTemplate } from '@asterdoc/render/docx'
import { checkTextTemplate, formValueResolver, TemplateError, type TemplateDiagnostic } from '@asterdoc/render/text'
import { isDocxMimeType, isTextTemplateMimeType } from '@asterdoc/schemas'
import { digestOf } from '@/integrity/digest'
import { buildTemplateTypeEnvironment, type TemplateArtifact } from '@/logic/design-time/validation/validate-templates'

const checkedTemplates = new WeakMap<object, Map<string, string>>()

function templateProblems(
  artifact: Form | Checklist | Document,
  layer: Layer,
  content: string | BinaryContent,
): TemplateDiagnostic[] {
  const env = buildTemplateTypeEnvironment(artifact as unknown as TemplateArtifact)
  const options =
    artifact.kind === 'form'
      ? { values: formValueResolver(artifact), ...(layer.format && { format: layer.format }) }
      : {}
  if (isDocxMimeType(layer.mimeType)) return checkDocxTemplate(content as BinaryContent, env, options)
  return checkTextTemplate(typeof content === 'string' ? content : new TextDecoder().decode(content), env, options)
}

export async function assertFileTemplateReads(
  artifact: Form | Checklist | Document,
  layerKey: string,
  layer: Layer,
  content: string | BinaryContent | undefined,
): Promise<void> {
  if (content === undefined || layer.kind !== 'file') return
  if (!isTextTemplateMimeType(layer.mimeType) && !isDocxMimeType(layer.mimeType)) return
  const digest = await digestOf(typeof content === 'string' ? new TextEncoder().encode(content) : content)
  let checked = checkedTemplates.get(artifact)
  if (!checked) checkedTemplates.set(artifact, (checked = new Map()))
  if (checked.get(layerKey) === digest) return
  const [first, ...rest] = templateProblems(artifact, layer, content)
  if (first && rest.length === 0) throw new TemplateError(first, layerKey)
  if (first) {
    const others = `The template has ${rest.length} more problem${rest.length === 1 ? '' : 's'}; validateLayers() lists every one.`
    throw new TemplateError({ ...first, message: `${first.message.replace(/\.$/, '')}. ${others}` }, layerKey)
  }
  checked.set(layerKey, digest)
}
