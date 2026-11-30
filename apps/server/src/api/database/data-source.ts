// Entry point for the TypeORM migrations CLI only (see the migration:* scripts).
// Nest does not use this file: it builds its connection in AppModule from the same options.
import "reflect-metadata"
import { DataSource } from "typeorm"
import { validate } from "../config/env.js"
import { createDataSourceOptions } from "./data-source-options.js"

export default new DataSource({
  ...createDataSourceOptions(validate(process.env)),
  // Migrations are needed only by the CLI; Nest never runs them on startup.
  // Glob patterns need forward slashes, import.meta.dirname has backslashes on Windows.
  migrations: [`${import.meta.dirname.replaceAll("\\", "/")}/migrations/*.ts`],
})
