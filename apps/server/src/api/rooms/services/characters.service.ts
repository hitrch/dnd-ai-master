import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common"
import { UsersService } from "../../users/users.service.js"
import { RoomsService } from "./rooms.service.js"
import type { Character, CharacterCreateBody } from "@dnd/shared"
import { INVALID_ACCESS_TOKEN } from "../../auth/guard/guard.types.js"
import { PostgresGameStore } from "../store/postgres-game-store.js"
import { CharacterTemplatesService } from "../../character-templates/character-templates.service.js"
import { RoomBusyError } from "../../../storage/errors.js"
import { addCharacterToState } from "../../../engine/initialState.js"
import type { GameData } from "../../../types.js"

@Injectable()
export class CharactersService {
  constructor(
    private readonly usersService: UsersService,
    private readonly roomsService: RoomsService,
    private readonly characterTemplatesService: CharacterTemplatesService,
    private readonly postgresGameStore: PostgresGameStore,
  ) {}

  async createCharacter(
    userId: string,
    roomId: string,
    characterInfo: CharacterCreateBody,
  ): Promise<Character> {
    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)
    await this.roomsService.assertRoomMember(userId, roomId)

    const template = await this.characterTemplatesService.getCharacterTemplateById(
      characterInfo.templateId,
    )
    if (!template) throw new NotFoundException("Template not found")

    let gameData: GameData
    try {
      gameData = await this.postgresGameStore.startAction(roomId)
    } catch (e) {
      if (e instanceof RoomBusyError) throw new ConflictException(e.message)
      throw e
    }

    try {
      const hasGameStarted = await this.roomsService.hasGameStartedInRoom(roomId)
      if (hasGameStarted) throw new ConflictException("The game has already started")

      const stateWithNewCharacter = addCharacterToState(gameData.gameState, template.data, {
        userId,
        name: characterInfo.name,
        appearance: characterInfo.appearance,
      })
      if (!stateWithNewCharacter)
        throw new ConflictException("User has already created a character")

      const newCharacter = stateWithNewCharacter.players.find(
        (character) => character.id === userId,
      )
      if (!newCharacter) throw new Error("Character not found in state after creation")

      await this.postgresGameStore.commitAction(roomId, {
        ...gameData,
        gameState: stateWithNewCharacter,
      })
      return newCharacter
    } catch (e) {
      await this.postgresGameStore.cancelAction(roomId)
      throw e
    }
  }
}
