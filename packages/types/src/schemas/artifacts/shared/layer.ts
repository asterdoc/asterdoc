/**
 * Layer types for artifact rendering
 */

/**
 * Field type for a signature slot. Mirrors SigningFieldType.
 */
export type SignatureSlotType = 'signature' | 'initials' | 'date_signed' | 'capacity' | 'printed_name'

/**
 * Where a signature slot lands in the sealed PDF.
 * - 'flow': the field sits where the template content places it — the render
 *   stage injects an invisible marker at the slot's placeholder and the
 *   placement stage locates it after conversion.
 * - absolute: fixed coordinates known at design time (PDF templates).
 * - anchor: found by literal document text after conversion; text must be
 *   unique unless `occurrence` picks a match (1-based, reading order).
 */
export type SignatureSlotPlacement =
  | 'flow'
  | { page: number; x: number; y: number; width: number; height: number }
  | {
      anchor: { text: string; offsetX?: number; offsetY?: number; occurrence?: number }
      width: number
      height: number
    }

/**
 * Signature slot: one signing field on a layer, keyed by slot id.
 */
export interface SignatureSlot {
  /** Party this slot binds to. index is 0-based for multi-party roles (default 0). */
  party: { role: string; index?: number }
  /** Type of signing field. */
  type: SignatureSlotType
  /** Whether the slot must be signed. Defaults to true. */
  required?: boolean
  /** Human-readable label. */
  label?: string
  /** Placement specification. */
  placement: SignatureSlotPlacement
}

/**
 * MIME types that name a React composition module.
 *
 * A composition is a React component in a `.tsx` or `.jsx` file. The layer that
 * declares one is a pointer to that module, so it is always a `FileLayer`: an
 * `InlineLayer` carrying one of these types is rejected at validation. Nothing
 * reads the file as content; the module is bound at render time.
 */
export type ReactLayerMimeType = 'text/tsx' | 'text/jsx'

/**
 * Inline layer with embedded text content.
 * Used for layers where content is stored directly in the artifact definition.
 */
export interface InlineLayer {
  /** Discriminator for inline layer type. */
  kind: 'inline'
  /**
   * MIME type of the content (e.g., text/markdown, text/html).
   * Never a {@link ReactLayerMimeType}: a React layer names a module and must
   * be a {@link FileLayer}.
   */
  mimeType: string
  /** Layer content with interpolation placeholders, such as `{{fields.fieldName}}`. */
  text: string
  /** Optional human-readable title for this layer. */
  title?: string
  /** Optional description of what this layer represents. */
  description?: string
  /**
   * How the layer prints values, over the formatter the caller renders with.
   * Only layers that print values declare one.
   */
  format?: LayerFormat
  /** Signature slots keyed by slot id, which is not a name every object already has, such as `toString`. */
  signatures?: Record<string, SignatureSlot>
}

/**
 * A font a PDF layer draws filled values and overlay text with.
 *
 * The font file is read through the same resolver as the layer's PDF, so it
 * travels with the artifact the same way. It must be a TrueType-outline font
 * program (.ttf).
 */
export interface LayerFont {
  /** Logical path passed unchanged to the bound resolver, like the layer's own path. */
  path: string
  /** Optional SHA-256 checksum for integrity verification. */
  checksum?: string
}

/**
 * A standard PDF font an artifact may choose for a PDF layer or a binding:
 * Helvetica, or Courier for monospace text. Every PDF viewer has them, so
 * nothing is embedded; they draw the Windows Latin 1 characters.
 */
export type StandardPdfFont = 'Helvetica' | 'Courier'

/**
 * How a layer or binding presents money values.
 *
 * Every choice left out stays with the level below: the layer's format under a
 * binding, the caller's formatter under a layer.
 */
export interface LayerMoneyFormat {
  /**
   * `none` prints the amount without a currency symbol or code, for a template
   * that pre-prints the symbol beside each money box.
   */
  currencyDisplay?: 'none'
  /**
   * Prints exactly this many fraction digits, rounding half away from zero:
   * with `0`, 1.999 prints 2 and 1234.5 prints 1,235. It replaces any
   * fraction or significant digits the level below sets.
   */
  fractionDigits?: 0 | 2
  /** Whether amounts print with grouping separators, such as the comma in 1,235. */
  useGrouping?: boolean
}

/**
 * A calendar date pattern made of tokens (`YYYY`, `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`)
 * and literal separators (`/`, `-`, `.`, `,`, space), with at most one year, month, and day token.
 */
export type LayerDatePattern = string

/**
 * How a layer or binding presents date values, as a full date, partial date,
 * or single date component.
 */
export interface LayerDateFormat {
  /**
   * Pattern of date tokens (`YYYY`, `YY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`)
   * and literal separators (`/`, `-`, `.`, `,`, space), with at most one year,
   * month, and day token (e.g., `MM/DD/YYYY`, `MMMM D`, `YY`).
   */
  pattern?: LayerDatePattern
  /**
   * Preprinted century (a multiple of 100 from `0` to `9900`, such as `2000`
   * or `1900`) beside a two-digit `YY` year box. Read-back adds it to recover
   * the full four-digit year without loss.
   */
  century?: number
}

/** How a phone number prints. */
export type LayerPhoneStyle = 'e164' | 'international' | 'national' | 'digits'

/** How a layer or binding presents phone numbers. The extension prints as with `e164`. */
export interface LayerPhoneFormat {
  /** `e164` as stored, `international`, `national`, or `digits` (the national significant number). */
  style?: LayerPhoneStyle
  /**
   * ISO 3166-1 alpha-2 region whose numbering plan the box is written in,
   * such as `US`. It refuses no number: a number of another plan prints in
   * its own layout. Reading back a number printed `national`, `digits` or as
   * a `nationalNumber` part takes the calling code from the phone field's
   * `countryCode`, else assumes this region's and marks the value lossy. A
   * phone field with a `countryCode` of another plan conflicts with it.
   */
  region?: string
}

/** How a layer or binding presents `enum` and `multiselect` values in text. */
export interface LayerChoiceFormat {
  /** `label` prints each option's label, `value` its value. Checkboxes, radios and dropdowns always take values. */
  display?: 'label' | 'value'
}

/** How a layer or binding presents `boolean` values in text. */
export interface LayerBooleanFormat {
  /** Printed for true, in place of the locale's word. */
  trueLabel?: string
  /** Printed for false, in place of the locale's word. */
  falseLabel?: string
}

/**
 * How a layer or binding presents a country: an address's `country` member
 * or a `country` field. The value is normalized first; without this format it
 * prints as stored.
 */
export interface LayerCountryFormat {
  /** `code` prints the ISO 3166-1 alpha-2 code, `name` the country name in the format's locale. */
  display: 'code' | 'name'
}

/**
 * How a layer or binding presents a subdivision: an address's `region` member
 * or a `region` field. Without this format it prints as stored.
 */
export interface LayerRegionFormat {
  /** `code` prints the ISO 3166-2 code after the dash (`ON`), `full` the whole code (`CA-ON`), `name` its English name. */
  display: 'code' | 'name' | 'full'
}

/**
 * Letter case applied to a printed value, last, after every other option and
 * after a join. `none` turns off an `upper` set at a lower level.
 */
export type LayerCase = 'upper' | 'none'

/** How a layer or binding presents person names. */
export interface LayerPersonFormat {
  /**
   * `family-first` prints the structured parts as "Last, First Middle
   * Suffix", without the title. A person with only `name` prints `name`.
   */
  order?: 'given-first' | 'family-first'
}

/** How a layer presents text values. */
export interface LayerTextFormat {
  /**
   * `true` (the default) prints each text value with its field's mask;
   * `false` prints the canonical value. A mask string is set per value, in a
   * {@link ValueTextFormat}.
   */
  mask?: boolean
}

/** How one value presents its text, on a PDF binding or a template placeholder. */
export interface ValueTextFormat {
  /**
   * `true` prints with the field's mask, `false` prints the canonical value,
   * and a mask string prints with that mask. Default: the field's mask.
   */
  mask?: boolean | string
}

/**
 * How values print. On a layer it applies over the formatter the caller
 * renders with; on a PDF binding, over the layer's format. Levels merge per
 * kind and per property: a binding's `money` keeps the layer's other money
 * choices, and `locale` replaces the level below.
 */
export interface LayerFormat {
  /** BCP 47 locale for names and words, such as `en-US`. */
  locale?: string
  /** How money values are presented. */
  money?: LayerMoneyFormat
  /** How date values are presented. */
  date?: LayerDateFormat
  /** How phone numbers are presented. */
  phone?: LayerPhoneFormat
  /** How choices are presented in text. */
  choice?: LayerChoiceFormat
  /** How booleans are presented in text. */
  boolean?: LayerBooleanFormat
  /** How countries are presented. */
  country?: LayerCountryFormat
  /** How subdivisions are presented. */
  region?: LayerRegionFormat
  /**
   * `upper` prints values in upper case with the locale's rules. On a layer it
   * skips email, uri and uuid fields; on a binding it applies to the whole
   * text box. Checkbox, radio and dropdown export values never change.
   */
  case?: LayerCase
  /** How person names are presented. */
  person?: LayerPersonFormat
  /** How text values are presented. */
  text?: LayerTextFormat
}

/**
 * How one value prints, on a PDF binding or a template placeholder, merged
 * over its layer's format. It takes every layer option, and its `text.mask`
 * may also name a mask of its own.
 */
export interface ValueFormat extends Omit<LayerFormat, 'text'> {
  /** How the text value is presented. */
  text?: ValueTextFormat
}

/**
 * File-backed layer with external file reference.
 * Used for layers where content is stored in a separate file.
 */
export interface FileLayer {
  /** Discriminator for file layer type. */
  kind: 'file'
  /**
   * MIME type of the file (e.g., application/pdf). A
   * {@link ReactLayerMimeType} declares a React composition.
   */
  mimeType: string
  /**
   * Logical path passed unchanged to the bound resolver. The CLI resolves paths
   * from a file-backed artifact's directory, or from cwd for stdin artifacts;
   * custom resolvers define their own semantics.
   *
   * For a React layer it is a pointer to the composition module, never read as
   * content. Binding that module by import executes it, so a renderer that does
   * so confines the path to the artifact's own directory.
   */
  path: string
  /** Optional human-readable title for this layer. */
  title?: string
  /** Optional description of what this layer represents. */
  description?: string
  /** Optional SHA-256 checksum for integrity verification. */
  checksum?: string
  /**
   * Font for filled values and overlay text. PDF layers only. A standard
   * font name draws every field in it; a TrueType file is tried first, then
   * each field's standard font.
   */
  font?: LayerFont | StandardPdfFont
  /**
   * How the layer prints values, over the formatter the caller renders with.
   * Only layers that print values declare one. It applies to this layer
   * alone; a layer that reuses these bindings through `bindingsFrom` declares
   * its own.
   */
  format?: LayerFormat
  /**
   * PDF layers only. Maps each AcroForm field name in the template (key) to
   * the Asterdoc path that fills it (value), such as `fields.name`.
   */
  bindings?: Bindings
  /** PDF layers only. Key of a sibling PDF layer whose bindings this layer reuses. */
  bindingsFrom?: string
  /** Signature slots keyed by slot id, which is not a name every object already has, such as `toString`. */
  signatures?: Record<string, SignatureSlot>
}

/**
 * Layer specification - one of inline or file.
 * Layers are named renderings of content artifacts into specific formats.
 */
export type Layer = InlineLayer | FileLayer

/**
 * One PDF binding written as an object with a path: the path a string binding
 * would be, with the format its value prints with or the part of it it prints.
 */
export interface PathBinding {
  /** The Asterdoc path, in the binding language a string binding uses: `fields.dob`, `ssn:2`, `status:married`. */
  path: string
  /**
   * How the value prints, merged over the layer's format. An option test such
   * as `status:married` takes none.
   */
  format?: ValueFormat
  /**
   * The piece of the value the field prints, as plain digits: a phone's
   * `countryCode`, `nationalNumber` or `extension`, and for +1 numbers
   * `areaCode` and `subscriberNumber`, which need a phone field with
   * `countryCode` `1`; a money amount's `units` or `cents`. Not on a `:`
   * qualifier. For date components, use `format.date.pattern` instead.
   */
  part?: ValuePart
  /** The standard font the field draws in, over the layer's font and the field's own. */
  font?: StandardPdfFont
  /**
   * Additional AcroForm text fields in the same PDF that receive text
   * overflowing this field, in order. Purely a PDF layer binding setting.
   */
  continuesIn?: string[]
  /** A binding object holds `path` or `template`, never both. */
  template?: never
}

/**
 * One PDF binding that prints several values in one field, with the text
 * between them: a template in the language text layers use.
 */
export interface TemplateBinding {
  /**
   * The text the field prints, such as
   * `{{fields.city}}, {{fields.state}} {{fields.zip}}`. It takes value
   * placeholders with their format modifiers, `{{#if}}` and `{{#unless}}`
   * blocks, and line breaks for a multi-line field; it takes no `{{#each}}`
   * loop and no signing directive.
   */
  template: string
  /**
   * How the template's values print, merged over the layer's format and under
   * each placeholder's format modifiers. Its `case` applies to the whole
   * field, the template's own text included.
   */
  format?: ValueFormat
  /** The standard font the field draws in, over the layer's font and the field's own. */
  font?: StandardPdfFont
  /**
   * Additional AcroForm text fields in the same PDF that receive text
   * overflowing this field, in order. Purely a PDF layer binding setting.
   */
  continuesIn?: string[]
  /** A binding object holds `path` or `template`, never both. */
  path?: never
  /** A template takes no part; a placeholder does, as `{{fields.phone | part="areaCode"}}`. */
  part?: never
}

/** One PDF binding written as an object: a {@link PathBinding} or a {@link TemplateBinding}. */
export type BindingObject = PathBinding | TemplateBinding

/**
 * A piece of a phone or money value that a binding or placeholder
 * prints on its own, as plain digits.
 */
export type ValuePart =
  'countryCode' | 'nationalNumber' | 'extension' | 'areaCode' | 'subscriberNumber' | 'units' | 'cents'

/** One PDF binding: a path string, or a binding object that carries a format, a part, or a template. */
export type BindingValue = string | BindingObject

/**
 * A PDF layer's bindings: each key is a fully qualified AcroForm field name in
 * the template, and each value is the Asterdoc path that fills it, as a string
 * or a {@link BindingObject}.
 */
export type Bindings = Record<string, BindingValue>
