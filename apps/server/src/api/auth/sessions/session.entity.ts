import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm"
import { User } from "../../users/user.entity.js"

@Entity("sessions")
export class Session {
  @PrimaryGeneratedColumn("uuid")
  id!: string

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user!: User

  @Column({ type: "uuid" })
  @Index()
  userId!: string

  @Column({ type: "varchar", length: 64, unique: true })
  tokenHash!: string

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date

  @Column({ type: "timestamptz" })
  expiresAt!: Date
}
