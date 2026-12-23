import { unzipSync, zipSync } from 'fflate'

const encoder = new TextEncoder()

const NAMESPACES =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:v="urn:schemas-microsoft-com:vml"'

/** A Word package with these files, and the parts Word needs around them. */
export function docxPackage(files: Record<string, string | Uint8Array>): Uint8Array {
  return zipSync({
    '[Content_Types].xml': encoder.encode(
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': encoder.encode(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    ...Object.fromEntries(
      Object.entries(files).map(([name, content]) => [
        name,
        typeof content === 'string' ? encoder.encode(content) : content,
      ]),
    ),
  })
}

/** A Word document whose body holds this markup. */
export function docx(body: string): Uint8Array {
  return docxPackage({ 'word/document.xml': wordPart('document', `<w:body>${body}</w:body>`) })
}

/** The source of a part whose root element is `name`. */
export function wordPart(name: string, content: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><w:${name} ${NAMESPACES}>${content}</w:${name}>`
}

/** The markup inside the body of a rendered document. */
export function bodyOf(document: Uint8Array): string {
  return partOf(document, 'word/document.xml').replace(/^[\s\S]*?<w:body>|<\/w:body>[\s\S]*$/g, '')
}

export function partOf(document: Uint8Array, part: string): string {
  return new TextDecoder().decode(unzipSync(document)[part])
}

export const run = (text: string, properties = '') =>
  `<w:r>${properties && `<w:rPr>${properties}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r>`

export const paragraph = (...content: string[]) =>
  `<w:p>${content.map((piece) => (piece.startsWith('<') ? piece : run(piece))).join('')}</w:p>`

export const cell = (...paragraphs: string[]) => `<w:tc>${paragraphs.join('')}</w:tc>`
export const row = (...cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`
export const table = (...rows: string[]) => `<w:tbl><w:tblPr/>${rows.join('')}</w:tbl>`

/** A text box, written twice as Word writes it: as a drawing, and as a picture for older readers. */
export const textBox = (content: string) =>
  `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict><v:textbox><w:txbxContent>${content}</w:txbxContent></v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r>`
