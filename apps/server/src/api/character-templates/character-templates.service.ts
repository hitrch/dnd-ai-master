import { Injectable, Logger } from "@nestjs/common"
import { InjectRepository } from "@nestjs/typeorm"
import { CharacterTemplate } from "./character-template.entity.js"
import type { Repository } from "typeorm"
import type { CharacterTemplateCreateBody, CharacterTemplateResponse } from "@dnd/shared"
import { processPostgresError } from "../common/utils/postgres-errors.js"

@Injectable()
export class CharacterTemplatesService {
  private readonly logger = new Logger(CharacterTemplatesService.name)

  constructor(
    @InjectRepository(CharacterTemplate)
    private readonly characterTemplateRepository: Repository<CharacterTemplate>,
  ) {}

  async createCharacterTemplate(
    template: CharacterTemplateCreateBody,
  ): Promise<CharacterTemplateResponse> {
    try {
      const createResult = await this.characterTemplateRepository.save(template)
      return this.transformToCharacterTemplateResponse(createResult)
    } catch (e) {
      throw processPostgresError(
        e,
        this.logger,
        "Failed to create character template",
        "Title already exists",
      )
    }
  }

  async getCharacterTemplates(): Promise<CharacterTemplateResponse[]> {
    const templates = await this.characterTemplateRepository.find({
      order: { title: "ASC" },
    })
    return templates.map((template) => this.transformToCharacterTemplateResponse(template))
  }

  private transformToCharacterTemplateResponse(
    characterTemplate: CharacterTemplate,
  ): CharacterTemplateResponse {
    return {
      id: characterTemplate.id,
      title: characterTemplate.title,
      description: characterTemplate.description,
      data: characterTemplate.data,
      createdAt: characterTemplate.createdAt.toISOString(),
    }
  }
}
