import { QueryFailedError } from "typeorm"
import { ConflictException, InternalServerErrorException, Logger } from "@nestjs/common"
import { z } from "zod"

const PG_UNIQUE_VIOLATION = "23505"
const PgDriverErrorSchema = z.object({
  code: z.string(),
  constraint: z.string().optional(),
})

export function processPostgresError(
  e: unknown,
  logger: Logger,
  internalErrorText: string,
  conflictException: string | Record<string, string>,
): unknown {
  if (e instanceof QueryFailedError) {
    const driverErrorParseResult = PgDriverErrorSchema.safeParse(e.driverError)
    if (!driverErrorParseResult.success) {
      logger.error(e.message + " " + z.prettifyError(driverErrorParseResult.error))
      return new InternalServerErrorException(internalErrorText)
    }

    const driverError = driverErrorParseResult.data
    if (driverError.code === PG_UNIQUE_VIOLATION) {
      if (typeof conflictException === "string") return new ConflictException(conflictException)

      if (driverError.constraint) {
        const error = conflictException[driverError.constraint]
        if (error) return new ConflictException(error)
      }
    }
    logger.error(
      `${e.message} code:${driverError.code} constraint:${driverError.constraint ?? "none"}`,
    )
    return new InternalServerErrorException(internalErrorText)
  }
  return e
}
