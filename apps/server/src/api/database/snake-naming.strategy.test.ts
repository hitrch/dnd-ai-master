import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { SnakeNamingStrategy } from "./snake-naming.strategy.js"

const strategy = new SnakeNamingStrategy()

describe("SnakeNamingStrategy", () => {
  it("converts camelCase property names to snake_case columns", () => {
    assert.equal(strategy.columnName("passwordHash", "", []), "password_hash")
    assert.equal(strategy.columnName("createdAt", "", []), "created_at")
  })

  it("keeps single-word names unchanged", () => {
    assert.equal(strategy.columnName("email", "", []), "email")
  })

  it("uses an explicit column name as is", () => {
    assert.equal(strategy.columnName("passwordHash", "legacyPwd", []), "legacyPwd")
  })

  it("prefixes embedded columns in snake_case", () => {
    assert.equal(strategy.columnName("zipCode", "", ["homeAddress"]), "home_address_zip_code")
  })

  it("does not convert explicit table names", () => {
    assert.equal(strategy.tableName("User", "users"), "users")
  })

  it("names relations and join columns in snake_case", () => {
    assert.equal(strategy.relationName("ownerUser"), "owner_user")
    assert.equal(strategy.joinColumnName("owner", "id"), "owner_id")
  })
})
