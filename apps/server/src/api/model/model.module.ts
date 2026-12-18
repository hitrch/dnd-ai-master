import { Module } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { createModel } from "../../setup.js"
import { ModelProviderOptionsSchema } from "../config/env.js"

export const MODEL = Symbol("MODEL")

@Module({
  providers: [
    {
      provide: MODEL,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const provider = config.get<unknown>("MODEL_PROVIDER")
        const modelOptions = {
          MODEL_PROVIDER: provider,
          GROQ_API_KEY: config.get<unknown>("GROQ_API_KEY"),
          GROQ_MODEL: config.get<unknown>("GROQ_MODEL"),
          GEMINI_API_KEY: config.get<unknown>("GEMINI_API_KEY"),
          GEMINI_MODEL: config.get<unknown>("GEMINI_MODEL"),
        }
        const parsedModelOptions = ModelProviderOptionsSchema.parse(modelOptions)
        return createModel(parsedModelOptions, { logging: false })
      },
    },
  ],
  exports: [MODEL],
})
export class ModelModule {}
