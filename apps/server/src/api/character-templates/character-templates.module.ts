import { Module } from "@nestjs/common"
import { TypeOrmModule } from "@nestjs/typeorm"
import { CharacterTemplate } from "./character-template.entity.js"
import { CharacterTemplatesController } from "./character-templates.controller.js"
import { CharacterTemplatesService } from "./character-templates.service.js"
import { UsersModule } from "../users/users.module.js"

@Module({
  imports: [TypeOrmModule.forFeature([CharacterTemplate]), UsersModule],
  controllers: [CharacterTemplatesController],
  providers: [CharacterTemplatesService],
  exports: [CharacterTemplatesService],
})
export class CharacterTemplatesModule {}
