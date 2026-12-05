import { test } from "node:test"
import assert from "node:assert/strict"
import { BadRequestException } from "@nestjs/common"
import { UuidPipe } from "./uuid.pipe.js"

const id = "8f0e6a8e-1c1b-4d38-9a51-0d6c7d3f2a11"

test("UuidPipe: a lower-case UUID passes unchanged", () => {
  assert.equal(UuidPipe.transform(id), id)
})

test("UuidPipe: upper and mixed case are normalized to lower case", () => {
  assert.equal(UuidPipe.transform(id.toUpperCase()), id)
  assert.equal(UuidPipe.transform("8F0e6A8e-1c1B-4d38-9A51-0d6c7D3f2a11"), id)
})

test("UuidPipe: anything that is not a UUID -> 400 before the database", () => {
  const invalid = [
    "abc",
    "",
    " " + id,
    id + " ",
    id.replaceAll("-", ""),
    id.slice(0, -1),
    id.slice(0, -1) + "g",
    "1; DROP TABLE users",
    undefined,
    42,
  ]
  for (const value of invalid) {
    assert.throws(
      () => UuidPipe.transform(value),
      (error: unknown) => {
        assert.ok(error instanceof BadRequestException, `expected 400 for ${String(value)}`)
        return true
      },
    )
  }
})
