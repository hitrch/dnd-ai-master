import { Injectable, Logger, NotFoundException } from "@nestjs/common"
import { InjectRepository } from "@nestjs/typeorm"
import { CharacterTemplate } from "./character-template.entity.js"
import type { Repository } from "typeorm"
import type {
  CharacterTemplateCreateBody,
  CharacterTemplateResponse,
  CharacterTemplateUpdateBody,
} from "@dnd/shared"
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

  async getCharacterTemplateById(templateId: string): Promise<CharacterTemplateResponse | null> {
    const template = await this.characterTemplateRepository.findOne({ where: { id: templateId } })
    if (!template) return null
    return this.transformToCharacterTemplateResponse(template)
  }

  async updateCharacterTemplate(
    templateId: string,
    template: CharacterTemplateUpdateBody,
  ): Promise<CharacterTemplateResponse> {
    let updateResult
    try {
      updateResult = await this.characterTemplateRepository.update(
        { id: templateId },
        {
          title: template.title,
          description: template.description,
          data: template.data,
        },
      )
    } catch (e) {
      throw processPostgresError(
        e,
        this.logger,
        "Failed to update character template",
        "Title already exists",
      )
    }
    if (!updateResult.affected) throw new NotFoundException("Character template not found")
    const updatedTemplate = await this.characterTemplateRepository.findOneBy({ id: templateId })
    if (!updatedTemplate) throw new Error("Character template deleted amid update")
    return this.transformToCharacterTemplateResponse(updatedTemplate)
  }

  async deleteCharacterTemplate(templateId: string): Promise<void> {
    const deleteResult = await this.characterTemplateRepository.delete({ id: templateId })
    if (!deleteResult.affected) throw new NotFoundException("Character template not found")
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
