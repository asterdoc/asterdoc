/**
 * Form field types for design-time field definitions
 */

import type {
  Coordinate,
  Bbox,
  Money,
  Address,
  Phone,
  Duration,
  Person,
  Organization,
  Identification,
} from '../../primitives'
import type { CondExpr } from '../shared/expressions/cond-expr'

// ============================================================================
// Base Field Properties
// ============================================================================

/**
 * Base field properties shared across all field types.
 * Provides common properties like label, required, visible, and description.
 */
/** The party role that gives an item, the roles of which one gives it, or `null` for an item that no party gives. */
export type FilledBy = string | string[] | null

export interface BaseField {
  /** The party role that gives this field. Omitted, the field takes the `filledBy` of the fieldset or list above it, then of the form. */
  filledBy?: FilledBy
  /** Human-readable label for the field. */
  label?: string
  /** Whether this field is required. Can be a boolean or expression. */
  required?: CondExpr
  /** Whether this field is visible. Can be a boolean or expression. Defaults to true. */
  visible?: CondExpr
  /** Long-form description or helper text displayed in the UI. */
  description?: string
  /**
   * Whether the value is sensitive: rule explanations, validation and render
   * errors, and AI tool errors print it as `[redacted]` with its kind and
   * length. A value under a sensitive
   * fieldset or list is sensitive too. Identification fields are sensitive
   * unless this is `false`, and so are the `taxId` and `entityId` of an
   * organization field.
   */
  sensitive?: boolean
}

/** Primitive value used by enum-style form fields. */
export type EnumOptionValue = string | number

/** Option object used by enum-style form fields. */
export interface EnumOption {
  /** Internal option value submitted by the field. */
  value: EnumOptionValue
  /** Optional human-readable label in the artifact source language, up to 1000 characters. */
  label?: string
}

/**
 * A fieldset field that contains nested fields.
 * This is a specific discriminated type where type is always 'fieldset'.
 */
export interface FieldsetField extends BaseField {
  /** Literal 'fieldset' discriminator. */
  type: 'fieldset'
  /** Nested field definitions keyed by identifier. */
  fields: Record<string, FormField>
}

/** An ordered, variable-length collection of form fields. */
export interface ListField extends BaseField {
  /** Literal `"list"` discriminator. */
  type: 'list'
  /** Definition applied to every item in the list. */
  item: FormField
  /** Minimum number of items accepted. */
  minItems?: number
  /** Maximum number of items accepted. */
  maxItems?: number
}

/**
 * Design-time form field definition.
 * A field is any control that captures user input or displays data.
 *
 * Note: This is a union type of all specific field types, not a generic interface.
 * This allows TypeScript to properly discriminate field types and access type-specific properties.
 */
export type FormField =
  | TextField
  | BooleanField
  | NumberField
  | CoordinateField
  | BboxField
  | MoneyField
  | AddressField
  | CountryField
  | RegionField
  | PhoneField
  | DurationField
  | EmailField
  | UuidField
  | UriField
  | EnumField
  | DateField
  | DatetimeField
  | TimeField
  | PersonField
  | OrganizationField
  | IdentificationField
  | MultiselectField
  | PercentageField
  | RatingField
  | FieldsetField
  | ListField

// ============================================================================
// Specific Field Types (Discriminated Union Types)
// ============================================================================

/**
 * Text input field.
 */
export interface TextField extends BaseField {
  /** Discriminator for text field type. */
  type: 'text'
  /** Minimum character length. */
  minLength?: number
  /** Maximum character length. */
  maxLength?: number
  /** Regular expression pattern for validation. */
  pattern?: string
  /**
   * Input mask: `#` a digit, `@` a letter, `*` a digit or letter; `\` makes
   * the next character a literal; every other character is a literal, such as
   * `###-##-####`. The stored value holds only the token characters; input is
   * accepted with or without the literals. `pattern` and `maxLength` apply to
   * the stored value.
   */
  mask?: string
  /** Default value for the field. */
  default?: string
}

/**
 * Boolean checkbox/toggle field.
 */
export interface BooleanField extends BaseField {
  /** Discriminator for boolean field type. */
  type: 'boolean'
  /** Default value for the field. */
  default?: boolean
}

/**
 * Number input field.
 */
export interface NumberField extends BaseField {
  /** Discriminator for number field type. */
  type: 'number'
  /** Minimum allowed value. */
  min?: number
  /** Maximum allowed value. */
  max?: number
  /**
   * Allowed increment: a value must be a multiple of `step` (for example 0.01
   * for cents). It also limits the fraction digits printed; without it, a
   * value prints the digits given.
   */
  step?: number
  /** Default value for the field. */
  default?: number
}

/**
 * Coordinate (latitude/longitude) input field.
 */
export interface CoordinateField extends BaseField {
  /** Discriminator for coordinate field type. */
  type: 'coordinate'
  /** Default value for the field. */
  default?: Coordinate
}

/**
 * Bounding box (geographic area) input field.
 */
export interface BboxField extends BaseField {
  /** Discriminator for bbox field type. */
  type: 'bbox'
  /** Default value for the field. */
  default?: Bbox
}

/**
 * Money amount input field.
 */
export interface MoneyField extends BaseField {
  /** Discriminator for money field type. */
  type: 'money'
  /** Minimum allowed amount. */
  min?: number
  /** Maximum allowed amount. */
  max?: number
  /** ISO 4217 alpha-3 currency code a value must use (for example USD). Omit to accept any currency. */
  currency?: string
  /** Default value for the field. */
  default?: Money
}

/**
 * Address input field.
 */
export interface AddressField extends BaseField {
  /** Discriminator for address field type. */
  type: 'address'
  /**
   * Store `country` as an ISO 3166-1 alpha-2 code and `region` as the ISO
   * 3166-2 code after the dash (`ON`). Names and other codes are converted on
   * input. Without it, the address stores what it is given.
   */
  codes?: boolean
  /** Default value for the field. */
  default?: Address
}

/**
 * Country field. The stored value is an ISO 3166-1 alpha-2 code in upper
 * case; input also takes an alpha-3 code or a country name.
 */
export interface CountryField extends BaseField {
  /** Discriminator for country field type. */
  type: 'country'
  /** Default value for the field: an ISO 3166-1 alpha-2 code. */
  default?: string
}

/**
 * State, province or other subdivision field. The stored value is the full
 * ISO 3166-2 code in upper case (`CA-ON`); input also takes the code after
 * the dash when `country` is set, or a subdivision name.
 */
export interface RegionField extends BaseField {
  /** Discriminator for region field type. */
  type: 'region'
  /** ISO 3166-1 alpha-2 code the subdivision must belong to. Omit to allow any. */
  country?: string
  /** Default value for the field: a full ISO 3166-2 code. */
  default?: string
}

/**
 * Phone number input field.
 */
export interface PhoneField extends BaseField {
  /** Discriminator for phone field type. */
  type: 'phone'
  /**
   * Country calling code a number must have, without `+`: `1` for the North
   * American plan. Omit to accept any plan.
   */
  countryCode?: string
  /** Default value for the field. */
  default?: Phone
}

/**
 * Duration (ISO 8601) input field.
 */
export interface DurationField extends BaseField {
  /** Discriminator for duration field type. */
  type: 'duration'
  /** Default value for the field. */
  default?: Duration
}

/**
 * Email address input field.
 */
export interface EmailField extends BaseField {
  /** Discriminator for email field type. */
  type: 'email'
  /** Minimum character length. */
  minLength?: number
  /** Maximum character length. */
  maxLength?: number
  /** Default value for the field. */
  default?: string
}

/**
 * UUID input field.
 */
export interface UuidField extends BaseField {
  /** Discriminator for UUID field type. */
  type: 'uuid'
  /** Minimum character length. */
  minLength?: number
  /** Maximum character length. */
  maxLength?: number
  /** Regular expression pattern for validation. */
  pattern?: string
  /** Default value for the field. */
  default?: string
}

/**
 * URI/URL input field.
 */
export interface UriField extends BaseField {
  /** Discriminator for URI field type. */
  type: 'uri'
  /** Minimum character length. */
  minLength?: number
  /** Maximum character length. */
  maxLength?: number
  /** Regular expression pattern for validation. */
  pattern?: string
  /** Default value for the field. */
  default?: string
}

/**
 * Enum/select dropdown field.
 */
export interface EnumField extends BaseField {
  /** Discriminator for enum field type. */
  type: 'enum'
  /** Available options for selection. */
  enum: readonly EnumOption[]
  /** Default value for the field. */
  default?: EnumOptionValue
}

/**
 * Date input field (ISO 8601 format: YYYY-MM-DD).
 */
export interface DateField extends BaseField {
  /** Discriminator for date field type. */
  type: 'date'
  /** Minimum allowed date in ISO 8601 format. */
  min?: string
  /** Maximum allowed date in ISO 8601 format. */
  max?: string
  /** Default value for the field. */
  default?: string
}

/**
 * Datetime input field (ISO 8601 with `Z` or a `±HH:MM` offset).
 */
export interface DatetimeField extends BaseField {
  /** Discriminator for datetime field type. */
  type: 'datetime'
  /** Minimum allowed datetime with an explicit timezone. */
  min?: string
  /** Maximum allowed datetime with an explicit timezone. */
  max?: string
  /** Default value for the field. */
  default?: string
}

/**
 * Time input field (HH:MM:SS format).
 */
export interface TimeField extends BaseField {
  /** Discriminator for time field type. */
  type: 'time'
  /** Minimum allowed time. */
  min?: string
  /** Maximum allowed time. */
  max?: string
  /** Default value for the field. */
  default?: string
}

/**
 * Person information input field.
 */
export interface PersonField extends BaseField {
  /** Discriminator for person field type. */
  type: 'person'
  /** Default value for the field. */
  default?: Person
}

/**
 * Organization information input field.
 */
export interface OrganizationField extends BaseField {
  /** Discriminator for organization field type. */
  type: 'organization'
  /** Default value for the field. */
  default?: Organization
}

/**
 * Identification document input field.
 */
export interface IdentificationField extends BaseField {
  /** Discriminator for identification field type. */
  type: 'identification'
  /** Allowed identification document types. */
  allowedTypes?: readonly string[]
  /** Default value for the field. */
  default?: Identification
}

/**
 * Multi-select field allowing multiple selections from options.
 */
export interface MultiselectField extends BaseField {
  /** Discriminator for multiselect field type. */
  type: 'multiselect'
  /** Available options for selection. */
  enum: readonly EnumOption[]
  /** Minimum number of selections required. */
  min?: number
  /** Maximum number of selections allowed. */
  max?: number
  /** Default value for the field. */
  default?: readonly EnumOptionValue[]
}

/**
 * Percentage input field (0-100 by default).
 */
export interface PercentageField extends BaseField {
  /** Discriminator for percentage field type. */
  type: 'percentage'
  /** Minimum value in percentage points. No minimum when absent. */
  min?: number
  /** Maximum value in percentage points. No maximum when absent. */
  max?: number
  /**
   * Most fraction digits printed: 6.875 with `precision: 2` prints 6.88%.
   * Without it, a value prints the digits given. It does not limit the value.
   */
  precision?: number
  /** Default value for the field. */
  default?: number
}

/**
 * Rating input field (1-5 by default).
 */
export interface RatingField extends BaseField {
  /** Discriminator for rating field type. */
  type: 'rating'
  /** Minimum rating value. @default 1 */
  min?: number
  /** Maximum rating value. @default 5 */
  max?: number
  /** Rating increment step. @default 1 */
  step?: number
  /** Default value for the field. */
  default?: number
}
