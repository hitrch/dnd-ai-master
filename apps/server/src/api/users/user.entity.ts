import { Column, CreateDateColumn, DeleteDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm"
import { type UserRole, UserRoleSchema } from "@dnd/shared"

@Entity("users")
export class User {
  @PrimaryGeneratedColumn("uuid")
  id!: string

  @Column({ type: "citext", unique: true })
  email!: string

  @Column({ type: "varchar", length: 255 })
  passwordHash!: string

  @Column({ type: "enum", enum: UserRoleSchema.options, default: "user" })
  role!: UserRole

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date

  @DeleteDateColumn({ type: "timestamptz" })
  deletedAt!: Date | null
}
