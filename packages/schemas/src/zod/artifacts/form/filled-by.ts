import { z } from 'zod'
import { IDENTIFIER_PATTERN } from '../../primitives/name'

const RoleIdSchema = z.string().min(1).max(50).regex(IDENTIFIER_PATTERN)

export const FilledBySchema = z
  .union([
    RoleIdSchema,
    z
      .array(RoleIdSchema)
      .min(1)
      .refine((roles) => new Set(roles).size === roles.length, { message: 'Each role is named once' }),
    z.null(),
  ])
  .describe(
    'The party role that gives this item, a list of roles of which one gives it, or null for an item that no party gives. An item with no filledBy takes the filledBy of the nearest fieldset or list above it, then of the form. A form that uses filledBy states one for every field, party role and annex',
  )
