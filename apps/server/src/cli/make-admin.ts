// Usage (from apps/server, database running): npm run user:make-admin -- <email>
// In PowerShell use npm.cmd, otherwise npm.ps1 swallows the `--`.
import dataSource from "../api/database/data-source.js"
import { User } from "../api/users/user.entity.js"
import { makeAdmin } from "../api/users/make-admin.js"

await dataSource.initialize()
try {
  const result = await makeAdmin(dataSource.getRepository(User), process.argv[2])
  if (result.isOk) {
    console.log(`User ${result.userId} (${process.argv[2]}) is now an admin.`)
  } else {
    console.error(result.errorText)
    process.exitCode = 1
  }
} finally {
  await dataSource.destroy()
}
