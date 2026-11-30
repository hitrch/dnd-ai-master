import { Body, Controller, Post } from "@nestjs/common"
import { AuthService } from "./auth.service.js"
import { ZodValidationPipe } from "../common/zod-validation.pipe.js"
import {
  type RegisterBody,
  RegisterBodySchema,
  type RegisterResponse,
  RegisterResponseSchema,
} from "@dnd/shared"
import { zodToOpenApiSchema } from "../common/zod-to-open-api-schema.js"
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiTags,
} from "@nestjs/swagger"

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("register")
  @ApiBody({ schema: zodToOpenApiSchema(RegisterBodySchema) })
  @ApiCreatedResponse({
    schema: zodToOpenApiSchema(RegisterResponseSchema),
    description: "User registered",
  })
  @ApiConflictResponse({ description: "User already exists" })
  @ApiBadRequestResponse({ description: "Request body failed validation" })
  async register(
    @Body(new ZodValidationPipe(RegisterBodySchema)) body: RegisterBody,
  ): Promise<RegisterResponse> {
    return this.authService.register(body)
  }
}
