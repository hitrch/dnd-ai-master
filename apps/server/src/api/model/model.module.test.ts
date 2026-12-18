import "reflect-metadata"
import { test } from "node:test"
import assert from "node:assert/strict"
import type { DynamicModule } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { NestFactory } from "@nestjs/core"
import { RetryingModelProvider } from "../../model/retryingModelProvider.js"
import { MODEL, ModelModule } from "./model.module.js"

class ConfigStubModule {}
class ConsumerModule {}
const CONSUMER = Symbol("CONSUMER")

// A separate module asks for MODEL, so a missing export fails here just as it would in RoomsModule
function startConsumer(env: Record<string, string>) {
  const configModule: DynamicModule = {
    module: ConfigStubModule,
    global: true,
    providers: [{ provide: ConfigService, useValue: { get: (key: string) => env[key] } }],
    exports: [ConfigService],
  }
  const consumerModule: DynamicModule = {
    module: ConsumerModule,
    imports: [configModule, ModelModule],
    providers: [{ provide: CONSUMER, inject: [MODEL], useFactory: (model: unknown) => model }],
  }
  return NestFactory.createApplicationContext(consumerModule, {
    logger: false,
    abortOnError: false,
  })
}

test("ModelModule: another module gets a model with retries, for either provider", async () => {
  const envs: Record<string, string>[] = [
    { MODEL_PROVIDER: "groq", GROQ_API_KEY: "key", GROQ_MODEL: "model", GEMINI_API_KEY: "" },
    { MODEL_PROVIDER: "gemini", GEMINI_API_KEY: "key", GEMINI_MODEL: "model" },
  ]
  for (const env of envs) {
    const app = await startConsumer(env)
    assert.ok(app.get<unknown>(CONSUMER) instanceof RetryingModelProvider)
    await app.close()
  }
})

test("ModelModule: the app does not start without the key of the chosen provider", async () => {
  await assert.rejects(
    startConsumer({ MODEL_PROVIDER: "groq", GROQ_MODEL: "model", GEMINI_API_KEY: "key" }),
    /GROQ_API_KEY/,
  )
})
