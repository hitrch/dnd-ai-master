import { CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm"
import { Room } from "./room.entity.js"
import { User } from "../../users/user.entity.js"

@Entity("room_members")
export class RoomMember {
  @PrimaryColumn({ type: "uuid" })
  roomId!: string

  @ManyToOne(() => Room, { onDelete: "CASCADE" })
  @JoinColumn()
  room!: Room

  @PrimaryColumn({ type: "uuid" })
  @Index()
  userId!: string

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn()
  user!: User

  @CreateDateColumn({ type: "timestamptz" })
  joinedAt!: Date
}
