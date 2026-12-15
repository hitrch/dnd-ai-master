import { z } from "zod"
import { CharacterSchema, ItemWithoutIdSchema } from "./state.js"
import { SkillSchema } from "./skills.js"

// Shop-window fields of a template: shown on the character choice screen, not part of the character.
export const CharacterTemplateTitleSchema = z.string().trim().min(1).max(50)
export const CharacterTemplateDescriptionSchema = z.string().trim().min(1).max(500)

export const MAX_TEMPLATE_ITEMS = 20

// Game data a character is created from. Field rules come from CharacterSchema, so there is one
// source of truth for limits such as armor class. Not included: id (= user id), name (given by
// the player), hp (= maxHp at the start), death save counters (zero at the start).
export const CharacterTemplateDataSchema = z.object({
  ...CharacterSchema.pick({
    maxHp: true,
    armorClass: true,
    initiativeModifier: true,
    money: true,
  }).shape,
  // Only known skills, any subset of them: z.record with an enum key would require every skill.
  skills: z.partialRecord(SkillSchema, CharacterSchema.shape.skills.valueType),
  // Items without ids: the engine gives ids when the character is created,
  // so they stay unique across the whole game state.
  inventory: z.array(ItemWithoutIdSchema).max(MAX_TEMPLATE_ITEMS),
})
export type CharacterTemplateData = z.infer<typeof CharacterTemplateDataSchema>

export const CharacterTemplateCreateBodySchema = z.object({
  title: CharacterTemplateTitleSchema,
  description: CharacterTemplateDescriptionSchema,
  data: CharacterTemplateDataSchema,
})
export type CharacterTemplateCreateBody = z.infer<typeof CharacterTemplateCreateBodySchema>

export const CharacterTemplateResponseSchema = z.object({
  id: z.uuid(),
  title: CharacterTemplateTitleSchema,
  description: CharacterTemplateDescriptionSchema,
  data: CharacterTemplateDataSchema,
  createdAt: z.iso.datetime(),
})
export type CharacterTemplateResponse = z.infer<typeof CharacterTemplateResponseSchema>
export const CharacterTemplatesResponseSchema = z.array(CharacterTemplateResponseSchema)

export const CharacterTemplateUpdateBodySchema = CharacterTemplateCreateBodySchema.partial().refine(
  (data) => {
    return Object.keys(data).length > 0
  },
  { error: "Request body must contain at least one field" },
)
export type CharacterTemplateUpdateBody = z.infer<typeof CharacterTemplateUpdateBodySchema>
