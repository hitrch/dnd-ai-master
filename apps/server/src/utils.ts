import { ToolArgsSchemas } from "@dnd/shared"
import type { ToolName } from "@dnd/shared"
import { z } from "zod"

export function isArrayNotEmpty<T>(arr: T[]): arr is [T, ...T[]] {
  return arr.length > 0
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function isTool(name: string): name is ToolName {
  return Object.hasOwn(ToolArgsSchemas, name)
}

export function safeParseData<TSchema extends z.ZodType>(
  data: unknown,
  schema: TSchema,
  additionalInfoOnError?: string,
): z.output<TSchema> {
  const safeParseResult = schema.safeParse(data)
  if (safeParseResult.success) return safeParseResult.data
  throw new Error(
    `Validation failed ${additionalInfoOnError ?? ""}: ${z.prettifyError(safeParseResult.error)}`,
  )
}
