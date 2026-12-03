import { z } from "zod"
import type { Repository } from "typeorm"
import type { User } from "./user.entity.js"

export type MakeAdminResult = { isOk: true; userId: string } | { isOk: false; errorText: string }

// Grants the admin role by email. The only way to get the first admin: the HTTP routes that
// change roles already require one. Run by hand with access to the database (see src/cli/make-admin.ts).
export async function makeAdmin(
  repository: Repository<User>,
  rawEmail: string | undefined,
): Promise<MakeAdminResult> {
  const parsed = z.email().safeParse(rawEmail)
  if (!parsed.success) return { isOk: false, errorText: `Not a valid email: ${String(rawEmail)}` }

  // The email column is citext, so the lookup ignores case like registration and login do.
  const user = await repository.findOneBy({ email: parsed.data })
  if (!user) return { isOk: false, errorText: `No user with email ${parsed.data}` }

  await repository.update({ id: user.id }, { role: "admin" })
  return { isOk: true, userId: user.id }
}
