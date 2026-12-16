import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from "typeorm"
import { Room } from "./room.entity.js"
import { User } from "../../users/user.entity.js"

@Entity("invitations")
@Unique(["roomId", "userId"])
export class Invitation {
  @PrimaryGeneratedColumn("uuid")
  id!: string

  @Column({ type: "uuid" })
  roomId!: string

  @ManyToOne(() => Room, { onDelete: "CASCADE" })
  @JoinColumn()
  room!: Room

  @Column({ type: "uuid" })
  @Index()
  userId!: string

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn()
  user!: User

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date
}
