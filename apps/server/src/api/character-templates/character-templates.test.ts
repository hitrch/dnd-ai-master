import "reflect-metadata"
import { test, type TestContext } from "node:test"
import assert from "node:assert/strict"
import { inspect } from "node:util"
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants.js"
import {
  ConflictException,
  HttpException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  RequestMethod,
} from "@nestjs/common"
import {
  getMetadataArgsStorage,
  QueryFailedError,
  type FindManyOptions,
  type Repository,
} from "typeorm"
import {
  CharacterTemplateCreateBodySchema,
  CharacterTemplateDataSchema,
  CharacterTemplateDescriptionSchema,
  CharacterTemplateResponseSchema,
  CharacterTemplatesResponseSchema,
  CharacterTemplateTitleSchema,
  CharacterTemplateUpdateBodySchema,
  MAX_TEMPLATE_ITEMS,
  SkillSchema,
  type CharacterTemplateCreateBody,
  type CharacterTemplateData,
  type CharacterTemplateResponse,
} from "@dnd/shared"
import { createDataSourceOptions } from "../database/data-source-options.js"
import { ZodValidationPipe } from "../common/pipes/zod-validation.pipe.js"
import { UuidPipe } from "../common/pipes/uuid.pipe.js"
import { IS_PUBLIC_KEY } from "../auth/guard/decorators/public.decorator.js"
import { ROLES_KEY } from "../auth/guard/decorators/roles.decorator.js"
import { RolesGuard } from "../auth/guard/roles.guard.js"
import { UsersModule } from "../users/users.module.js"
import { CharacterTemplate } from "./character-template.entity.js"
import { CharacterTemplatesService } from "./character-templates.service.js"
import { CharacterTemplatesController } from "./character-templates.controller.js"
import { CharacterTemplatesModule } from "./character-templates.module.js"
import { INITIAL_CHARACTER_TEMPLATES } from "./initial-templates.js"

const warrior: CharacterTemplateData = {
  maxHp: 12,
  armorClass: 16,
  initiativeModifier: 1,
  money: 10,
  skills: { athletics: 5, intimidation: 2 },
  inventory: [
    {
      name: "Длинный меч",
      kind: "weapon",
      attackBonus: 5,
      damage: { diceCount: 1, diceSides: 8, bonus: 3 },
    },
    {
      name: "Зелье лечения",
      kind: "healing_potion",
      healing: { diceCount: 2, diceSides: 4, bonus: 2 },
    },
    { name: "Верёвка", kind: "other", description: "Пеньковая, 15 метров" },
  ],
}

// --- CharacterTemplateDataSchema ---

test("CharacterTemplateDataSchema: a complete warrior passes unchanged", () => {
  assert.deepEqual(CharacterTemplateDataSchema.parse(warrior), warrior)
})

test("CharacterTemplateDataSchema: skills are any subset of the known ones, even none", () => {
  assert.equal(CharacterTemplateDataSchema.safeParse({ ...warrior, skills: {} }).success, true)
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, skills: { stealth: 3 } }).success,
    true,
  )
})

test("CharacterTemplateDataSchema: an unknown skill (typo) is rejected", () => {
  const result = CharacterTemplateDataSchema.safeParse({ ...warrior, skills: { stelth: 3 } })
  assert.equal(result.success, false)
})

test("CharacterTemplateDataSchema: skill values keep the character's limits", () => {
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, skills: { athletics: 16 } }).success,
    false,
  )
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, skills: { athletics: 1.5 } }).success,
    false,
  )
})

test("CharacterTemplateDataSchema: number limits come from CharacterSchema", () => {
  const invalid: Partial<Record<keyof CharacterTemplateData, unknown>>[] = [
    { maxHp: 0 },
    { maxHp: 201 },
    { armorClass: 26 },
    { initiativeModifier: -6 },
    { money: -1 },
    { money: 1.5 },
  ]
  for (const patch of invalid) {
    assert.equal(
      CharacterTemplateDataSchema.safeParse({ ...warrior, ...patch }).success,
      false,
      JSON.stringify(patch),
    )
  }
})

test("CharacterTemplateDataSchema: items carry no id; an id given by the client is stripped", () => {
  const parsed = CharacterTemplateDataSchema.parse({
    ...warrior,
    inventory: [{ id: "i1", name: "Верёвка", kind: "other", description: "Пеньковая" }],
  })
  assert.deepEqual(parsed.inventory, [{ name: "Верёвка", kind: "other", description: "Пеньковая" }])
})

test("CharacterTemplateDataSchema: items are checked by kind", () => {
  const badWeapon = { name: "Меч", kind: "weapon", attackBonus: 5 }
  const unknownKind = { name: "Кольцо", kind: "ring" }
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: [badWeapon] }).success,
    false,
  )
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: [unknownKind] }).success,
    false,
  )
})

test(`CharacterTemplateDataSchema: at most ${MAX_TEMPLATE_ITEMS} items, an empty inventory is fine`, () => {
  const rope = { name: "Верёвка", kind: "other", description: "Пеньковая" }
  const items = (count: number) => Array.from({ length: count }, () => rope)

  assert.equal(CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: [] }).success, true)
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: items(MAX_TEMPLATE_ITEMS) })
      .success,
    true,
  )
  assert.equal(
    CharacterTemplateDataSchema.safeParse({ ...warrior, inventory: items(MAX_TEMPLATE_ITEMS + 1) })
      .success,
    false,
  )
})

test("CharacterTemplateDataSchema: id, name, hp and death save counters are not template data", () => {
  const parsed = CharacterTemplateDataSchema.parse({
    ...warrior,
    id: "u1",
    name: "Арвен",
    hp: 3,
    saveRollFails: 2,
    saveRollSuccesses: 1,
    isStabilizedAfterSave: true,
  })
  assert.deepEqual(Object.keys(parsed).sort(), [
    "armorClass",
    "initiativeModifier",
    "inventory",
    "maxHp",
    "money",
    "skills",
  ])
})

test("CharacterTemplateDataSchema: every field is required", () => {
  for (const key of Object.keys(warrior)) {
    const copy: Record<string, unknown> = { ...warrior }
    delete copy[key]
    assert.equal(CharacterTemplateDataSchema.safeParse(copy).success, false, key)
  }
})

// --- title and description ---

test("CharacterTemplateTitleSchema: trimmed, then 1..50", () => {
  assert.equal(CharacterTemplateTitleSchema.parse("  Воин-человек  "), "Воин-человек")
  assert.equal(CharacterTemplateTitleSchema.safeParse("   ").success, false)
  assert.equal(CharacterTemplateTitleSchema.safeParse("x".repeat(50)).success, true)
  assert.equal(CharacterTemplateTitleSchema.safeParse("x".repeat(51)).success, false)
})

test("CharacterTemplateDescriptionSchema: trimmed, then 1..500", () => {
  assert.equal(CharacterTemplateDescriptionSchema.parse(" Крепкий боец. "), "Крепкий боец.")
  assert.equal(CharacterTemplateDescriptionSchema.safeParse("").success, false)
  assert.equal(CharacterTemplateDescriptionSchema.safeParse("x".repeat(500)).success, true)
  assert.equal(CharacterTemplateDescriptionSchema.safeParse("x".repeat(501)).success, false)
})

// --- entity ---

function column(property: string) {
  return getMetadataArgsStorage().columns.find(
    (c) => c.target === CharacterTemplate && c.propertyName === property,
  )
}

test("CharacterTemplate: registered for migrations and the app", () => {
  const options = createDataSourceOptions({
    POSTGRES_HOST: "h",
    POSTGRES_PORT: 1,
    POSTGRES_USER: "u",
    POSTGRES_PASSWORD: "p",
    POSTGRES_DB: "d",
  })
  assert.ok((options.entities as unknown[]).includes(CharacterTemplate))
  const table = getMetadataArgsStorage().tables.find((t) => t.target === CharacterTemplate)
  assert.equal(table?.name, "character_templates")
})

test("CharacterTemplate: title is case-insensitive unique citext (length kept by Zod); description length matches; data is jsonb", () => {
  assert.equal(column("title")?.options.type, "citext")
  assert.equal(column("title")?.options.length, undefined)
  assert.equal(column("title")?.options.unique, true)
  assert.equal(column("description")?.options.length, 500)
  assert.equal(column("data")?.options.type, "jsonb")
  assert.equal(CharacterTemplateTitleSchema.maxLength, 50)
  assert.equal(CharacterTemplateDescriptionSchema.maxLength, 500)
})

// --- POST /character-templates: schemas ---

const templateId = "33333333-3333-4333-8333-333333333333"
const createdAt = new Date("2026-12-14T12:00:00.000Z")

const body: CharacterTemplateCreateBody = {
  title: "Воин-человек",
  description: "Крепкий боец ближнего боя.",
  data: warrior,
}

test("CharacterTemplateCreateBodySchema: trims title and description, checks data, strips other fields", () => {
  const parsed = CharacterTemplateCreateBodySchema.parse({
    title: "  Воин-человек ",
    description: " Крепкий боец ближнего боя. ",
    data: warrior,
    id: templateId,
    createdAt: createdAt.toISOString(),
  })
  assert.deepEqual(parsed, body)
})

test("CharacterTemplateCreateBodySchema: every field is required; bad data is rejected", () => {
  for (const key of Object.keys(body)) {
    const copy: Record<string, unknown> = { ...body }
    delete copy[key]
    assert.equal(CharacterTemplateCreateBodySchema.safeParse(copy).success, false, key)
  }
  assert.equal(
    CharacterTemplateCreateBodySchema.safeParse({ ...body, title: "   " }).success,
    false,
  )
  assert.equal(
    CharacterTemplateCreateBodySchema.safeParse({
      ...body,
      data: { ...warrior, skills: { stelth: 3 } },
    }).success,
    false,
  )
})

test("CharacterTemplateResponseSchema: has the id; createdAt is an ISO string, not a Date", () => {
  const response = { id: templateId, ...body, createdAt: createdAt.toISOString() }
  assert.equal(CharacterTemplateResponseSchema.safeParse(response).success, true)
  assert.equal(CharacterTemplateResponseSchema.safeParse({ ...response, createdAt }).success, false)
  const { id: _id, ...withoutId } = response
  assert.equal(CharacterTemplateResponseSchema.safeParse(withoutId).success, false)
})

// --- POST /character-templates: service ---

// Same shape TypeORM produces when pg rejects the INSERT.
function templateInsertFailed(code: string): QueryFailedError {
  const driverError = Object.assign(new Error(`database error ${code}`), {
    code,
    table: "character_templates",
    detail: `Key (title)=(Воин-человек) already exists.`,
  })
  return new QueryFailedError(
    'INSERT INTO "character_templates"("id", "title", "description", "data", "created_at") VALUES (DEFAULT, $1, $2, $3, DEFAULT)',
    [body.title, body.description, JSON.stringify(body.data)],
    driverError,
  )
}

function mockLoggerError(t: TestContext) {
  return t.mock.method(Logger.prototype, "error", () => {})
}

function createService(
  options: {
    saveError?: Error
    rows?: CharacterTemplate[]
    updateError?: Error
    affected?: number
    // undefined: findOneBy finds nothing (the row vanished after the UPDATE).
    foundRow?: CharacterTemplate
    deleteAffected?: number
    deleteError?: Error
  } = {},
) {
  const deletes: unknown[] = []
  const saves: unknown[] = []
  const finds: FindManyOptions<CharacterTemplate>[] = []
  const updates: unknown[][] = []
  const findOneBys: unknown[] = []
  const repository = {
    update: async (...args: unknown[]) => {
      updates.push(args)
      if (options.updateError !== undefined) throw options.updateError
      // Postgres UPDATE: affected is set, raw is empty (no RETURNING).
      return { affected: options.affected ?? 1, raw: [], generatedMaps: [] }
    },
    delete: async (where: unknown) => {
      deletes.push(where)
      if (options.deleteError !== undefined) throw options.deleteError
      return { affected: options.deleteAffected ?? 1, raw: [] }
    },
    findOneBy: async (where: unknown) => {
      findOneBys.push(where)
      return options.foundRow ?? null
    },
    save: async (data: Record<string, unknown>) => {
      saves.push(data)
      if (options.saveError !== undefined) throw options.saveError
      // What Postgres fills in: generated id and CreateDateColumn.
      return { ...data, id: templateId, createdAt }
    },
    find: async (findOptions: FindManyOptions<CharacterTemplate>) => {
      finds.push(findOptions)
      return options.rows ?? []
    },
  } as unknown as Repository<CharacterTemplate>
  return {
    service: new CharacterTemplatesService(repository),
    saves,
    finds,
    updates,
    findOneBys,
    deletes,
  }
}

test("CharacterTemplatesService.createCharacterTemplate: saves exactly the body; returns exactly what the client gets", async () => {
  const { service, saves } = createService()

  const result = await service.createCharacterTemplate(body)

  assert.deepEqual(saves, [body])
  const expected: CharacterTemplateResponse = {
    id: templateId,
    title: body.title,
    description: body.description,
    data: body.data,
    createdAt: createdAt.toISOString(),
  }
  assert.deepEqual(result, expected)
  assert.equal(CharacterTemplateResponseSchema.safeParse(result).success, true)
})

test("CharacterTemplatesService.createCharacterTemplate: title taken (23505, any case — citext) -> 409, nothing logged", async (t) => {
  const loggerError = mockLoggerError(t)
  const { service } = createService({ saveError: templateInsertFailed("23505") })

  await assert.rejects(service.createCharacterTemplate(body), (error: unknown) => {
    assert.ok(error instanceof ConflictException, "expected ConflictException")
    assert.equal(error.getStatus(), 409)
    assert.match(error.message, /title/i)
    return true
  })
  assert.equal(loggerError.mock.callCount(), 0)
})

test("CharacterTemplatesService.createCharacterTemplate: other database error -> 500 with a log line naming the code", async (t) => {
  const loggerError = mockLoggerError(t)
  const { service } = createService({ saveError: templateInsertFailed("22P02") })

  await assert.rejects(service.createCharacterTemplate(body), (error: unknown) => {
    assert.ok(
      error instanceof InternalServerErrorException,
      "expected InternalServerErrorException",
    )
    assert.match(error.message, /template/i)
    return true
  })
  assert.equal(loggerError.mock.callCount(), 1)
  assert.ok(inspect(loggerError.mock.calls[0]!.arguments).includes("22P02"))
})

test("CharacterTemplatesService.createCharacterTemplate: non-database error is rethrown as is", async (t) => {
  mockLoggerError(t)
  const original = new Error("connection terminated unexpectedly")
  const { service } = createService({ saveError: original })

  await assert.rejects(service.createCharacterTemplate(body), (error: unknown) => {
    assert.equal(error, original)
    return true
  })
})

// --- POST /character-templates: controller and module ---

// @nestjs/swagger does not export its metadata keys (DECORATORS lives under dist/, closed by "exports").
const API_RESPONSE = "swagger/apiResponse"

test("CharacterTemplatesController.createCharacterTemplate: POST /character-templates, protected (no @Public)", () => {
  const handler = CharacterTemplatesController.prototype.createCharacterTemplate

  assert.equal(
    Reflect.getMetadata(PATH_METADATA, CharacterTemplatesController),
    "character-templates",
  )
  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.POST)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), "/")
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, CharacterTemplatesController), undefined)
})

test("CharacterTemplatesController: RolesGuard on the class, the admin role only on the write method", () => {
  // @Roles without RolesGuard is plain metadata nobody reads: the route would be open to everyone.
  assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, CharacterTemplatesController), [RolesGuard])
  assert.deepEqual(
    Reflect.getMetadata(ROLES_KEY, CharacterTemplatesController.prototype.createCharacterTemplate),
    ["admin"],
  )
  // No class-level role: reading (GET) must stay open to every signed-in user.
  assert.equal(Reflect.getMetadata(ROLES_KEY, CharacterTemplatesController), undefined)
})

test("CharacterTemplatesController.createCharacterTemplate: the body is validated with CharacterTemplateCreateBodySchema", () => {
  const args = Object.values(
    Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      CharacterTemplatesController,
      "createCharacterTemplate",
    ) as Record<string, { index: number; pipes: unknown[] }>,
  )
  const bodyArg = args.find((arg) => arg.index === 0)

  assert.ok(bodyArg, "the body must be the first argument")
  assert.equal(bodyArg.pipes.length, 1)
  const pipe = bodyArg.pipes[0]
  assert.ok(pipe instanceof ZodValidationPipe)
  assert.deepEqual(pipe.transform({ ...body, title: ` ${body.title} ` }), body)
  assert.throws(() => pipe.transform({ ...body, data: { ...warrior, inventory: "none" } }))
})

test("CharacterTemplatesController.createCharacterTemplate: passes the body, returns the service result", async () => {
  const received: unknown[] = []
  const response = { id: templateId, ...body, createdAt: createdAt.toISOString() }
  const service = {
    createCharacterTemplate: async (...args: unknown[]) => {
      received.push(args)
      return response
    },
  } as unknown as CharacterTemplatesService

  const result = await new CharacterTemplatesController(service).createCharacterTemplate(body)

  assert.deepEqual(received, [[body]])
  assert.equal(result, response)
})

test("CharacterTemplatesController.createCharacterTemplate: Swagger documents 201, 400, 401, 403 and 409", () => {
  const responses = Reflect.getMetadata(
    API_RESPONSE,
    CharacterTemplatesController.prototype.createCharacterTemplate,
  ) as Record<string, unknown>

  assert.deepEqual(Object.keys(responses).sort(), ["201", "400", "401", "403", "409"])
})

test("CharacterTemplatesModule: imports UsersModule, so RolesGuard can get UsersService", () => {
  // RolesGuard is created in the controller's module; AuthModule does not export UsersService.
  const imports = Reflect.getMetadata("imports", CharacterTemplatesModule) as unknown[]
  assert.ok(imports.includes(UsersModule))
  assert.deepEqual(Reflect.getMetadata("controllers", CharacterTemplatesModule), [
    CharacterTemplatesController,
  ])
  assert.deepEqual(Reflect.getMetadata("providers", CharacterTemplatesModule), [
    CharacterTemplatesService,
  ])
})

// --- GET /character-templates ---

function stored(id: string, title: string, created: string): CharacterTemplate {
  return {
    id,
    title,
    description: `Описание: ${title}`,
    data: warrior,
    createdAt: new Date(created),
  }
}

test("CharacterTemplatesResponseSchema: accepts an empty list, rejects a Date createdAt", () => {
  assert.equal(CharacterTemplatesResponseSchema.safeParse([]).success, true)
  const item = { id: templateId, ...body, createdAt: createdAt.toISOString() }
  assert.equal(CharacterTemplatesResponseSchema.safeParse([item]).success, true)
  assert.equal(CharacterTemplatesResponseSchema.safeParse([{ ...item, createdAt }]).success, false)
})

test("CharacterTemplatesService.getCharacterTemplates: one query for all templates, alphabetical by title", async () => {
  const { service, finds } = createService()

  await service.getCharacterTemplates()

  assert.equal(finds.length, 1)
  // title is unique (citext), so it alone gives a stable order: no tie-breaker needed.
  assert.deepEqual(finds[0]!.order, { title: "ASC" })
  assert.equal(finds[0]!.where, undefined, "the catalogue is the same for everyone")
})

test("CharacterTemplatesService.getCharacterTemplates: keeps the database order; each item is exactly what the client gets", async () => {
  const rows = [
    stored("44444444-4444-4444-8444-444444444444", "Варвар", "2026-12-14T10:00:00.000Z"),
    stored(templateId, "Воин-человек", "2026-12-13T10:00:00.000Z"),
  ]
  const { service } = createService({ rows })

  const result = await service.getCharacterTemplates()

  assert.deepEqual(
    result,
    rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      data: row.data,
      createdAt: row.createdAt.toISOString(),
    })),
  )
  assert.equal(CharacterTemplatesResponseSchema.safeParse(result).success, true)
})

test("CharacterTemplatesService.getCharacterTemplates: no templates -> empty list, not an error", async () => {
  const { service } = createService({ rows: [] })
  assert.deepEqual(await service.getCharacterTemplates(), [])
})

test("CharacterTemplatesService: POST and GET build the same item for the same row", async () => {
  const { service } = createService({
    rows: [stored(templateId, body.title, createdAt.toISOString())],
  })
  const created = await service.createCharacterTemplate({
    ...body,
    description: `Описание: ${body.title}`,
  })
  const [listed] = await service.getCharacterTemplates()
  assert.deepEqual(listed, created)
})

test("CharacterTemplatesController.getCharacterTemplates: GET /character-templates, protected, open to every role", () => {
  const handler = CharacterTemplatesController.prototype.getCharacterTemplates

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.GET)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), "/")
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  // No @Roles: RolesGuard on the class lets it through without a database lookup.
  assert.equal(Reflect.getMetadata(ROLES_KEY, handler), undefined)
  assert.equal(Reflect.getMetadata(GUARDS_METADATA, handler), undefined)
})

test("CharacterTemplatesController.getCharacterTemplates: Swagger documents 200 and 401", () => {
  const responses = Reflect.getMetadata(
    API_RESPONSE,
    CharacterTemplatesController.prototype.getCharacterTemplates,
  ) as Record<string, unknown>

  assert.deepEqual(Object.keys(responses).sort(), ["200", "401"])
})

test("CharacterTemplatesController.getCharacterTemplates: returns the service result", async () => {
  const response = [{ id: templateId, ...body, createdAt: createdAt.toISOString() }]
  const service = {
    getCharacterTemplates: async () => response,
  } as unknown as CharacterTemplatesService

  assert.equal(await new CharacterTemplatesController(service).getCharacterTemplates(), response)
})

// --- PATCH /character-templates/:id: schema ---

test("CharacterTemplateUpdateBodySchema: any single field is enough; fields keep their rules (trim)", () => {
  assert.deepEqual(CharacterTemplateUpdateBodySchema.parse({ title: "  Варвар " }), {
    title: "Варвар",
  })
  assert.deepEqual(CharacterTemplateUpdateBodySchema.parse({ description: " Злой. " }), {
    description: "Злой.",
  })
  assert.deepEqual(CharacterTemplateUpdateBodySchema.parse({ data: warrior }), { data: warrior })
  assert.deepEqual(CharacterTemplateUpdateBodySchema.parse(body), body)
})

test("CharacterTemplateUpdateBodySchema: an empty body is rejected with a clear message", () => {
  const result = CharacterTemplateUpdateBodySchema.safeParse({})
  assert.equal(result.success, false)
  assert.match(result.error.issues[0]!.message, /at least one field/i)
})

test("CharacterTemplateUpdateBodySchema: only unknown fields -> stripped -> empty -> rejected", () => {
  assert.equal(CharacterTemplateUpdateBodySchema.safeParse({ foo: 1 }).success, false)
  assert.equal(CharacterTemplateUpdateBodySchema.safeParse({ id: templateId }).success, false)
})

test("CharacterTemplateUpdateBodySchema: a present field must be valid; null is not 'absent'", () => {
  const invalid: Record<string, unknown>[] = [
    { title: "   " },
    { title: "x".repeat(51) },
    { description: "" },
    { title: null },
    { data: null },
    { title: "Варвар", description: "x".repeat(501) },
  ]
  for (const patch of invalid) {
    assert.equal(
      CharacterTemplateUpdateBodySchema.safeParse(patch).success,
      false,
      JSON.stringify(patch),
    )
  }
})

test("CharacterTemplateUpdateBodySchema: data is replaced whole, a partial data is rejected", () => {
  assert.equal(CharacterTemplateUpdateBodySchema.safeParse({ data: { maxHp: 20 } }).success, false)
  assert.equal(
    CharacterTemplateUpdateBodySchema.safeParse({ data: { ...warrior, skills: { stelth: 1 } } })
      .success,
    false,
  )
})

// --- PATCH /character-templates/:id: service ---

const updatedRow = stored(templateId, "Варвар", createdAt.toISOString())

test("CharacterTemplatesService.updateCharacterTemplate: UPDATE by id with exactly the known fields; absent ones are undefined (TypeORM skips them)", async () => {
  const { service, updates } = createService({ foundRow: updatedRow })
  // Extra fields cannot come through the pipe; this checks the object is built explicitly.
  const patch = { title: "Варвар", id: "55555555-5555-4555-8555-555555555555" }

  await service.updateCharacterTemplate(templateId, patch)

  assert.equal(updates.length, 1)
  assert.deepEqual(updates[0], [
    { id: templateId },
    { title: "Варвар", description: undefined, data: undefined },
  ])
})

test("CharacterTemplatesService.updateCharacterTemplate: reads the row back by id and returns exactly what the client gets", async () => {
  const { service, findOneBys } = createService({ foundRow: updatedRow })

  const result = await service.updateCharacterTemplate(templateId, { title: "Варвар" })

  assert.deepEqual(findOneBys, [{ id: templateId }])
  const expected: CharacterTemplateResponse = {
    id: templateId,
    title: updatedRow.title,
    description: updatedRow.description,
    data: updatedRow.data,
    createdAt: createdAt.toISOString(),
  }
  assert.deepEqual(result, expected)
  assert.equal(CharacterTemplateResponseSchema.safeParse(result).success, true)
})

test("CharacterTemplatesService.updateCharacterTemplate: no such template (affected 0) -> 404, no read-back", async (t) => {
  const loggerError = mockLoggerError(t)
  const { service, findOneBys } = createService({ affected: 0, foundRow: updatedRow })

  await assert.rejects(
    service.updateCharacterTemplate(templateId, { title: "Варвар" }),
    (error: unknown) => {
      assert.ok(error instanceof NotFoundException, "expected NotFoundException")
      assert.equal(error.getStatus(), 404)
      assert.match(error.message, /template/i)
      return true
    },
  )
  assert.deepEqual(findOneBys, [])
  assert.equal(loggerError.mock.callCount(), 0)
})

test("CharacterTemplatesService.updateCharacterTemplate: title taken by another template (23505) -> 409, nothing logged", async (t) => {
  const loggerError = mockLoggerError(t)
  const { service, findOneBys } = createService({ updateError: templateInsertFailed("23505") })

  await assert.rejects(
    service.updateCharacterTemplate(templateId, { title: "Варвар" }),
    (error: unknown) => {
      assert.ok(error instanceof ConflictException, "expected ConflictException")
      assert.match(error.message, /title/i)
      return true
    },
  )
  assert.deepEqual(findOneBys, [])
  assert.equal(loggerError.mock.callCount(), 0)
})

test("CharacterTemplatesService.updateCharacterTemplate: other database error -> 500 with a log line naming the code", async (t) => {
  const loggerError = mockLoggerError(t)
  const { service } = createService({ updateError: templateInsertFailed("22P02") })

  await assert.rejects(
    service.updateCharacterTemplate(templateId, { title: "Варвар" }),
    (error: unknown) => {
      assert.ok(
        error instanceof InternalServerErrorException,
        "expected InternalServerErrorException",
      )
      assert.match(error.message, /template/i)
      return true
    },
  )
  assert.equal(loggerError.mock.callCount(), 1)
  assert.ok(inspect(loggerError.mock.calls[0]!.arguments).includes("22P02"))
})

test("CharacterTemplatesService.updateCharacterTemplate: non-database error is rethrown as is", async (t) => {
  mockLoggerError(t)
  const original = new Error("connection terminated unexpectedly")
  const { service } = createService({ updateError: original })

  await assert.rejects(
    service.updateCharacterTemplate(templateId, { title: "Варвар" }),
    (error: unknown) => {
      assert.equal(error, original)
      return true
    },
  )
})

test("CharacterTemplatesService.updateCharacterTemplate: row deleted between UPDATE and read-back -> a plain error (500), not a client error", async () => {
  const { service } = createService({ affected: 1 })

  await assert.rejects(
    service.updateCharacterTemplate(templateId, { title: "Варвар" }),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.ok(!(error instanceof HttpException), "decided: not a 4xx")
      assert.match(error.message, /deleted/i)
      return true
    },
  )
})

// --- PATCH /character-templates/:id: controller ---

test("CharacterTemplatesController.updateCharacterTemplate: PATCH /character-templates/:id, admin only, not public", () => {
  const handler = CharacterTemplatesController.prototype.updateCharacterTemplate

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.PATCH)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id")
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  assert.deepEqual(Reflect.getMetadata(ROLES_KEY, handler), ["admin"])
})

test("CharacterTemplatesController.updateCharacterTemplate: :id via UuidPipe, body via CharacterTemplateUpdateBodySchema", () => {
  const args = Object.values(
    Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      CharacterTemplatesController,
      "updateCharacterTemplate",
    ) as Record<string, { index: number; data: unknown; pipes: unknown[] }>,
  )
  const idArg = args.find((arg) => arg.data === "id")
  assert.ok(idArg, "the id path param must be bound with @Param('id')")
  assert.equal(idArg.index, 0)
  assert.deepEqual(idArg.pipes, [UuidPipe])

  const bodyArg = args.find((arg) => arg.index === 1)
  assert.ok(bodyArg, "the body must be the second argument")
  assert.equal(bodyArg.data, undefined, "the whole body, not one field")
  assert.equal(bodyArg.pipes.length, 1)
  const pipe = bodyArg.pipes[0]
  assert.ok(pipe instanceof ZodValidationPipe)
  assert.deepEqual(pipe.transform({ title: " Варвар " }), { title: "Варвар" })
  assert.throws(() => pipe.transform({}))
})

test("CharacterTemplatesController.updateCharacterTemplate: passes id and body, returns the service result", async () => {
  const received: unknown[] = []
  const response = { id: templateId, ...body, createdAt: createdAt.toISOString() }
  const service = {
    updateCharacterTemplate: async (...args: unknown[]) => {
      received.push(args)
      return response
    },
  } as unknown as CharacterTemplatesService
  const patch = { title: "Варвар" }

  const result = await new CharacterTemplatesController(service).updateCharacterTemplate(
    templateId,
    patch,
  )

  assert.deepEqual(received, [[templateId, patch]])
  assert.equal(result, response)
})

test("CharacterTemplatesController.updateCharacterTemplate: Swagger documents 200, 400, 401, 403, 404 and 409", () => {
  const responses = Reflect.getMetadata(
    API_RESPONSE,
    CharacterTemplatesController.prototype.updateCharacterTemplate,
  ) as Record<string, unknown>

  assert.deepEqual(Object.keys(responses).sort(), ["200", "400", "401", "403", "404", "409"])
})

// --- DELETE /character-templates/:id ---

test("CharacterTemplatesService.deleteCharacterTemplate: one DELETE by id, no read before it", async () => {
  const { service, deletes, findOneBys, finds } = createService()

  const result = await service.deleteCharacterTemplate(templateId)

  assert.equal(result, undefined)
  assert.deepEqual(deletes, [{ id: templateId }])
  assert.deepEqual(findOneBys, [])
  assert.deepEqual(finds, [])
})

test("CharacterTemplatesService.deleteCharacterTemplate: nothing deleted (missing or already deleted) -> 404 naming the template", async () => {
  const { service } = createService({ deleteAffected: 0 })

  await assert.rejects(service.deleteCharacterTemplate(templateId), (error: unknown) => {
    assert.ok(error instanceof NotFoundException, "expected NotFoundException")
    assert.equal(error.getStatus(), 404)
    assert.match(error.message, /template/i)
    assert.doesNotMatch(error.message, /invitation/i)
    return true
  })
})

test("CharacterTemplatesService.deleteCharacterTemplate: a database error is not turned into 404", async () => {
  const original = new Error("connection terminated unexpectedly")
  const { service } = createService({ deleteError: original })

  await assert.rejects(service.deleteCharacterTemplate(templateId), (error: unknown) => {
    assert.equal(error, original)
    return true
  })
})

test("CharacterTemplatesController.deleteCharacterTemplate: DELETE /character-templates/:id, 204, admin only, :id via UuidPipe", () => {
  const handler = CharacterTemplatesController.prototype.deleteCharacterTemplate

  assert.equal(Reflect.getMetadata(METHOD_METADATA, handler), RequestMethod.DELETE)
  assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":id")
  assert.equal(Reflect.getMetadata(HTTP_CODE_METADATA, handler), 204)
  assert.equal(Reflect.getMetadata(IS_PUBLIC_KEY, handler), undefined)
  assert.deepEqual(Reflect.getMetadata(ROLES_KEY, handler), ["admin"])

  const args = Object.values(
    Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      CharacterTemplatesController,
      "deleteCharacterTemplate",
    ) as Record<string, { index: number; data: unknown; pipes: unknown[] }>,
  )
  assert.equal(args.length, 1)
  assert.equal(args[0]!.data, "id")
  assert.deepEqual(args[0]!.pipes, [UuidPipe])
})

test("CharacterTemplatesController.deleteCharacterTemplate: passes the id, returns nothing", async () => {
  const received: unknown[] = []
  const service = {
    deleteCharacterTemplate: async (...args: unknown[]) => {
      received.push(args)
    },
  } as unknown as CharacterTemplatesService

  const result = await new CharacterTemplatesController(service).deleteCharacterTemplate(templateId)

  assert.deepEqual(received, [[templateId]])
  assert.equal(result, undefined)
})

test("CharacterTemplatesController.deleteCharacterTemplate: Swagger documents 204, 400, 401, 403 and 404", () => {
  const responses = Reflect.getMetadata(
    API_RESPONSE,
    CharacterTemplatesController.prototype.deleteCharacterTemplate,
  ) as Record<string, unknown>

  assert.deepEqual(Object.keys(responses).sort(), ["204", "400", "401", "403", "404"])
})

// --- initial templates (seed data) ---

test("INITIAL_CHARACTER_TEMPLATES: each one passes the POST body schema unchanged (already trimmed)", () => {
  assert.ok(INITIAL_CHARACTER_TEMPLATES.length > 0)
  for (const template of INITIAL_CHARACTER_TEMPLATES) {
    assert.deepEqual(CharacterTemplateCreateBodySchema.parse(template), template, template.title)
  }
})

test("INITIAL_CHARACTER_TEMPLATES: titles are unique ignoring case, as the citext column demands", () => {
  const titles = INITIAL_CHARACTER_TEMPLATES.map((t) => t.title.toLowerCase())
  assert.equal(new Set(titles).size, titles.length)
})

test("INITIAL_CHARACTER_TEMPLATES: every template states every known skill and can attack", () => {
  for (const { title, data } of INITIAL_CHARACTER_TEMPLATES) {
    assert.deepEqual(Object.keys(data.skills).sort(), [...SkillSchema.options].sort(), title)
    assert.ok(
      data.inventory.some((item) => item.kind === "weapon"),
      `${title} has no weapon`,
    )
  }
})
