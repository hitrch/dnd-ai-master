// Usage: npm run migration:generate -w @dnd/server -- <Name>
// Generates src/api/database/migrations/<timestamp>-<Name>.ts from the difference
// between the entities and the current database schema. The database must be running.
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"

const dir = "src/api/database/migrations"
const name = process.argv[2]
if (!name || !/^[A-Z][A-Za-z0-9]*$/.test(name)) {
  console.error("Usage: npm run migration:generate -- <Name>  (PascalCase, e.g. CreateUsers)")
  process.exit(1)
}
if (existsSync(dir) && readdirSync(dir).some((f) => f.endsWith(`-${name}.ts`))) {
  console.error(`A migration named ${name} already exists in ${dir}`)
  process.exit(1)
}

// The generator names the file `${timestamp}-${name}.ts`; passing the timestamp lets us find it.
const timestamp = Date.now()
const file = `${dir}/${timestamp}-${name}.ts`
const run = (command, args) => spawnSync(command, args, { stdio: "inherit", shell: true }).status

const status = run("npm", [
  "run",
  "typeorm",
  "--",
  "migration:generate",
  `${dir}/${name}`,
  "--esm",
  "--pretty",
  "-t",
  String(timestamp),
])
if (status !== 0 || !existsSync(file)) process.exit(status || 1)

// The generator imports types as values; verbatimModuleSyntax requires `import type`.
const source = readFileSync(file, "utf8").replace(
  'import { MigrationInterface, QueryRunner } from "typeorm"',
  'import type { MigrationInterface, QueryRunner } from "typeorm"',
)
writeFileSync(file, source)
process.exit(run("npx", ["prettier", "--write", file]) ?? 1)
