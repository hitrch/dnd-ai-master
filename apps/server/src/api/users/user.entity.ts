import { Column, CreateDateColumn, DeleteDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm"
import { type UserRole, UserRoleSchema } from "@dnd/shared"

// Name of the UNIQUE (email) constraint in the database, Postgres reports it when an email is taken
export const USER_EMAIL_UNIQUE_CONSTRAINT = "UQ_97672ac88f789774dd47f7c8be3"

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

  @Column({ type: "citext", unique: true })
  nickname!: string

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date

  @DeleteDateColumn({ type: "timestamptz" })
  deletedAt!: Date | null
}
