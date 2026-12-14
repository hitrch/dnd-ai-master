import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common"
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe.js"
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger"
import { zodToOpenApiSchema } from "../common/utils/zod-to-open-api-schema.js"
import { Roles } from "../auth/guard/decorators/roles.decorator.js"
import {
  type CharacterTemplateCreateBody,
  CharacterTemplateCreateBodySchema,
  type CharacterTemplateResponse,
  CharacterTemplateResponseSchema,
  CharacterTemplatesResponseSchema,
} from "@dnd/shared"
import { CharacterTemplatesService } from "./character-templates.service.js"
import { RolesGuard } from "../auth/guard/roles.guard.js"

@UseGuards(RolesGuard)
@Controller("character-templates")
export class CharacterTemplatesController {
  constructor(private readonly characterTemplatesService: CharacterTemplatesService) {}

  @Post()
  @Roles("admin")
  @ApiBody({ schema: zodToOpenApiSchema(CharacterTemplateCreateBodySchema) })
  @ApiCreatedResponse({
    schema: zodToOpenApiSchema(CharacterTemplateResponseSchema),
    description: "Character template created",
  })
  @ApiBadRequestResponse({ description: "Request body failed validation" })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token, or user no longer exists" })
  @ApiForbiddenResponse({
    description: "User does not have the required role",
  })
  @ApiConflictResponse({ description: "Title already exists" })
  async createCharacterTemplate(
    @Body(new ZodValidationPipe(CharacterTemplateCreateBodySchema))
    body: CharacterTemplateCreateBody,
  ): Promise<CharacterTemplateResponse> {
    return this.characterTemplatesService.createCharacterTemplate(body)
  }

  @Get()
  @ApiOkResponse({
    schema: zodToOpenApiSchema(CharacterTemplatesResponseSchema),
    description: "Character templates list",
  })
  @ApiUnauthorizedResponse({ description: "Missing or invalid token" })
  async getCharacterTemplates(): Promise<CharacterTemplateResponse[]> {
    return this.characterTemplatesService.getCharacterTemplates()
  }
}
