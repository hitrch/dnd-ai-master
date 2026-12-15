import { z } from "zod"
import type { Repository } from "typeorm"
import { CharacterTemplateCreateBodySchema } from "@dnd/shared"
import { CharacterTemplate } from "./character-template.entity.js"

export type SeedTemplatesResult =
  { isOk: true; inserted: string[]; skipped: string[] } | { isOk: false; errorText: string }

const InsertedRowsSchema = z.array(z.object({ title: z.string() }))

// Adds the starter templates the catalogue does not have yet. Safe to run again: a title that is
// already taken (ignoring case, the column is citext) is skipped, never overwritten, so an admin's
// edits survive. Run by hand with access to the database (see src/cli/seed-templates.ts).
export async function seedTemplates(
  repository: Repository<CharacterTemplate>,
  templates: unknown[],
): Promise<SeedTemplatesResult> {
  // The data file is typed, but types do not check trim or lengths: the same rules as POST.
  const parsed = z.array(CharacterTemplateCreateBodySchema).safeParse(templates)
  if (!parsed.success) {
    return { isOk: false, errorText: `Invalid seed data: ${z.prettifyError(parsed.error)}` }
  }
  if (parsed.data.length === 0) return { isOk: true, inserted: [], skipped: [] }

  // One statement: INSERT ... ON CONFLICT DO NOTHING RETURNING title. Skipped rows raise no error
  // and return nothing, so RETURNING is how we tell inserted from skipped.
  const result = await repository
    .createQueryBuilder()
    .insert()
    .into(CharacterTemplate)
    .values(
      parsed.data.map((template) => ({
        title: template.title,
        description: template.description,
        data: template.data,
      })),
    )
    .orIgnore()
    .returning(["title"])
    .execute()

  const rows = InsertedRowsSchema.safeParse(result.raw)
  if (!rows.success) {
    return { isOk: false, errorText: `Unexpected INSERT result: ${z.prettifyError(rows.error)}` }
  }
  const inserted = rows.data.map((row) => row.title)
  const insertedKeys = new Set(inserted.map((title) => title.toLowerCase()))
  const skipped = parsed.data
    .map((template) => template.title)
    .filter((title) => !insertedKeys.has(title.toLowerCase()))
  return { isOk: true, inserted, skipped }
}
