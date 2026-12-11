import { z } from "zod"
import { ZodValidationPipe } from "./zod-validation.pipe.js"

export const UuidSchema = z.uuid().toLowerCase()
export const UuidPipe = new ZodValidationPipe(UuidSchema)
