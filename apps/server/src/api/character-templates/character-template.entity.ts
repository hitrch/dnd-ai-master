import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm"
import type { CharacterTemplateData } from "@dnd/shared"

@Entity("character_templates")
export class CharacterTemplate {
  @PrimaryGeneratedColumn("uuid")
  id!: string

  // Unique in the database: two templates with one title would be indistinguishable on the choice
  // screen; a duplicate is caught by 23505, like e-mail. citext makes it case-insensitive
  // ("Warrior" = "warrior") while keeping the title as typed. citext has no length modifier,
  // so the 1..50 limit lives only in CharacterTemplateTitleSchema.
  @Column({ type: "citext", unique: true })
  title!: string

  @Column({ type: "varchar", length: 500 })
  description!: string

  // TypeORM does not check jsonb contents: the type is a promise kept by Zod on input
  // (CharacterTemplateDataSchema).
  @Column({ type: "jsonb" })
  data!: CharacterTemplateData

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date
}
