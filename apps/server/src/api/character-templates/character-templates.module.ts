import { Module } from "@nestjs/common"
import { TypeOrmModule } from "@nestjs/typeorm"
import { CharacterTemplate } from "./character-template.entity.js"

@Module({
  imports: [TypeOrmModule.forFeature([CharacterTemplate])],
})
export class CharacterTemplatesModule {}
