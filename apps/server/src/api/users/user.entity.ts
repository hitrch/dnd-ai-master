import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm"

@Entity("users")
export class User {
  @PrimaryGeneratedColumn("uuid")
  id!: string

  @Column({ type: "citext", unique: true })
  email!: string

  @Column({ type: "varchar", length: 255 })
  passwordHash!: string

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date
}
