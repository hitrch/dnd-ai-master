// Usage (from apps/server, database running): npm.cmd run templates:seed
// Adds the starter character templates; safe to run again (existing titles are skipped).
import dataSource from "../api/database/data-source.js"
import { CharacterTemplate } from "../api/character-templates/character-template.entity.js"
import { seedTemplates } from "../api/character-templates/seed-templates.js"
import { INITIAL_CHARACTER_TEMPLATES } from "../api/character-templates/initial-templates.js"

await dataSource.initialize()
try {
  const result = await seedTemplates(
    dataSource.getRepository(CharacterTemplate),
    INITIAL_CHARACTER_TEMPLATES,
  )
  if (result.isOk) {
    console.log(`Inserted ${result.inserted.length}: ${result.inserted.join(", ") || "-"}`)
    console.log(
      `Skipped (title exists) ${result.skipped.length}: ${result.skipped.join(", ") || "-"}`,
    )
  } else {
    console.error(result.errorText)
    process.exitCode = 1
  }
} finally {
  await dataSource.destroy()
}
