# AI Dungeon Master

A web app where players play a D&D-style tabletop RPG together, with an AI acting as the game master. A personal, non-commercial project built for learning.

## Overview

Players describe what their characters do. The AI game master narrates the world, plays NPCs and enemies, and reacts to the players' choices. Dice rolls, checks, attacks, damage, hit points, turn order and inventory are handled by a rules engine rather than improvised by the model, so the game stays fair and consistent.

## How it works

Language models are good storytellers but unreliable referees: they miscount hit points, forget inventory and tend to go easy on players. The project splits the work accordingly:

- **Code owns the game state and the rules.** The rules engine is a set of pure functions; randomness is passed in, so every rule is deterministic under test.
- **The model narrates.** It changes the game only by calling tools (for example `attack` or `give_items`) and describes the results the engine returns. Numbers the player names ("I rolled a 20") are ignored.
- **Every tool call is validated.** Arguments from the model are checked against Zod schemas shared by the whole codebase; the same schemas produce the JSON Schema the model sees.
- **Refusals go back to the model.** A rule violation (not your turn, no such item) returns to the model as a tool result, so it can correct itself instead of the action failing.
- **One player message is one transaction.** The model may call tools over several rounds; the state is committed only when the whole action succeeds and rolled back otherwise.
- **The model always sees the current state.** The game state is injected into every request, so the narration stays consistent with the numbers.
- **Long games stay coherent.** Older turns are compacted, then folded into a running summary, and the model keeps a "world book" of short facts (NPCs, places, quests, deals).
- **The model provider is replaceable.** The master depends on a small `generate(messages, tools, instruction)` interface; Groq and Gemini are implemented, with retries and rate-limit handling in a separate decorator.

## What the master can do

| Area | Tools |
|---|---|
| Checks | `roll_check` (d20 + skill vs DC) |
| Combat | `start_combat` (initiative), `attack`, `end_turn`, `end_combat`; turns pass and fights end automatically |
| Damage and healing | `apply_damage` (traps, falls), `apply_heal`, `apply_healing_potion` |
| Dying | `death_save`; in combat death saves are rolled by the engine when the turn passes |
| Items and coins | `give_items`, `transfer_items` (looting, trading), `delete_items` |
| World | `spawn_enemies`, `change_location`, `update_world_book` |

## Status

Work in progress. The single-player core is done and playable from the console. The HTTP API (NestJS + PostgreSQL) has accounts, roles and rooms; invitations are in progress. Storing games in the database, multiplayer over WebSocket and the web client are next.

| Part | State |
|---|---|
| Rules engine | done: checks, weapon attacks with crits, damage, healing, death saves, initiative and turns, inventory, spawning enemies, locations |
| Model integration | done: Groq (default) and Gemini, tools, master prompt, retries and rate limits |
| Memory | done: history compaction, summary, world book |
| Console client | done |
| Server skeleton | done: NestJS, PostgreSQL + TypeORM with migrations, env validation, Zod validation, Swagger from Zod schemas, `/health` |
| Accounts | done: registration, login (argon2), JWT access tokens, refresh tokens in an httpOnly cookie with atomic rotation, logout, rate limits |
| Roles and admin | done: `user`/`admin` roles, user list, role change, soft delete of users |
| Rooms | done: create, list own, rename, delete |
| Invitations | in progress: invite a user to a room; list, accept and decline are next |
| Game state in the database | next |
| Multiplayer (WebSocket): room snapshots, presence, streaming | planned |
| Web client (React) | planned |
| Moderation, deployment, test-mode payments | planned |

Known issues in the master's behaviour: it sometimes states hit points aloud, cannot handle fleeing from combat yet, and does not clean up outdated world book notes.

## Tech stack

- TypeScript and Node.js (ES modules), npm workspaces
- [Zod](https://zod.dev) for schemas, validation and JSON Schema for tools
- [Groq](https://console.groq.com) via `groq-sdk` (default model `openai/gpt-oss-120b`) and Google Gemini via `@google/genai`
- [NestJS](https://nestjs.com) (built with SWC), Swagger via `@nestjs/swagger`, `@nestjs/jwt`, `@nestjs/throttler`
- PostgreSQL 18 in Docker Compose, [TypeORM](https://typeorm.io) with migrations
- argon2 for passwords, JWT access tokens, refresh tokens in httpOnly cookies
- Built-in `node:test` runner, ESLint (typescript-eslint, type-checked rules), Prettier, husky + lint-staged pre-commit hook
- Planned: React (Vite), WebSockets

## Project structure

```
packages/shared/src     schemas and types shared by server and client: game state, tool arguments, events
apps/server/src
  engine/               rules engine (pure functions)
  master/               the master: action loop, tool execution, prompt and tool descriptions
  model/                model provider interface, errors, retries; groq/ and gemini/ implementations
  storage/              game state storage (in memory for now)
  api/                  HTTP API (NestJS), one module per feature
    auth/               registration, login, tokens, guards, sessions
    users/ admin/       users, roles, admin routes
    rooms/              rooms, members, invitations
    health/             health check
    config/ database/   environment validation, data source, migrations
    common/             shared pipes and helpers
  cli/                  console client, admin script
  setup.ts              wiring: model provider from environment, sample starting scene
```

The game core (`engine/`, `master/`, `model/`, `storage/`) does not depend on NestJS.

## Getting started

### Prerequisites

- Node.js 22 or newer
- Docker (for PostgreSQL; only needed for the HTTP server)
- A Groq API key ([console.groq.com](https://console.groq.com)) or a Gemini API key ([Google AI Studio](https://aistudio.google.com))

### Setup

```bash
npm install
```

Copy `.env.example` to `.env` in the repository root (it is git-ignored) and fill it in: model provider keys for the game, `JWT_SECRET_KEY` and `POSTGRES_*` for the server.

Free tiers have per-minute and per-day token limits, and model availability changes over time; check what your key can use.

### Play in the console

```bash
npm run play -w @dnd/server
```

Type what your character does. `/state` prints the game state, `/exit` quits. Add `-- --debug` to log every model request (in PowerShell use `npm.cmd`, since `npm.ps1` drops the `--`).

### Run the HTTP server

```bash
docker compose up -d --wait                   # PostgreSQL
cd apps/server
npm run migration:run                         # apply database migrations
npm run start:dev                             # NestJS with reload, port from PORT (3000)
npm run user:make-admin -- someone@mail.com   # optional: make a registered user an admin
npm run templates:seed                        # add the starter character templates
```

`templates:seed` adds the starter set of character templates (fighter, rogue, cleric, wizard; data in
`src/api/character-templates/initial-templates.ts`), validated with the same schema as
`POST /character-templates`. It is safe to run again: a template whose title already exists (case-insensitive)
is skipped, never overwritten, so changes made by an admin survive. It prints what was inserted and what was skipped;
exit code 1 if the data is invalid.

API docs: Swagger UI at `/swagger`, OpenAPI JSON at `/swagger-json`.

### Test, lint and format

```bash
npm test -w @dnd/server
npm run typecheck
npm run lint
npm run format:check
```

A pre-commit hook runs ESLint and Prettier on staged files, then the type check.

## Disclaimer

This is an unofficial hobby project and is not affiliated with or endorsed by Wizards of the Coast. The rules are based on the freely licensed D&D 5e System Reference Document 5.1 (CC BY 4.0); the setting and characters are original.

## License

No license has been chosen yet.
