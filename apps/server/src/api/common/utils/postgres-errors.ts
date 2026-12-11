import { QueryFailedError } from "typeorm"
import { ConflictException, InternalServerErrorException, Logger } from "@nestjs/common"
import { z } from "zod"

const PG_UNIQUE_VIOLATION = "23505"
const PgDriverErrorSchema = z.object({
  code: z.string(),
})

export function processPostgresError(
  e: unknown,
  logger: Logger,
  internalErrorText: string,
  conflictExceptionText: string,
): unknown {
  if (e instanceof QueryFailedError) {
    const driverErrorParseResult = PgDriverErrorSchema.safeParse(e.driverError)
    if (!driverErrorParseResult.success) {
      logger.error(e.message + " " + z.prettifyError(driverErrorParseResult.error))
      return new InternalServerErrorException(internalErrorText)
    }

    if (driverErrorParseResult.data.code === PG_UNIQUE_VIOLATION) {
      return new ConflictException(conflictExceptionText)
    }
    logger.error(e.message + " code:" + driverErrorParseResult.data.code)
    return new InternalServerErrorException(internalErrorText)
  }
  return e
}
