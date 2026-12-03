import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm"
import { type Role, RoleSchema } from "@dnd/shared"

@Entity("users")
export class User {
  @PrimaryGeneratedColumn("uuid")
  id!: string

  @Column({ type: "citext", unique: true })
  email!: string

  @Column({ type: "varchar", length: 255 })
  passwordHash!: string

  @Column({ type: "enum", enum: RoleSchema.options, default: "user" })
  role!: Role

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date
}
