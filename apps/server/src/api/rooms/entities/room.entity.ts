import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm"
import type { GameState } from "@dnd/shared"
import { User } from "../../users/user.entity.js"
import type { StoryMessage } from "../../../model/types.js"

@Entity("rooms")
export class Room {
  @PrimaryGeneratedColumn("uuid")
  id!: string

  @Column({ type: "varchar", length: 100 })
  name!: string

  @Column({ type: "uuid" })
  ownerId!: string

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn()
  owner!: User

  @Column({ type: "boolean", default: false })
  hasGameStarted!: boolean

  @Column({ type: "text", nullable: true })
  setting!: string | null

  @Column({ type: "jsonb" })
  gameState!: GameState

  @Column({ type: "jsonb", default: [] })
  history!: StoryMessage[]

  @Column({ type: "text", default: "" })
  summary!: string

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date
}
