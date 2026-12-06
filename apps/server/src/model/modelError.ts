export interface ModelErrorOptions extends ErrorOptions {
  retryAfterMs?: number
}

export class ModelError extends Error {
  public readonly isRetryable: boolean
  public readonly retryAfterMs: number | undefined

  constructor(message: string, isRetryable: boolean, options?: ModelErrorOptions) {
    super(message, options)
    this.name = "ModelError"
    this.isRetryable = isRetryable
    this.retryAfterMs = options?.retryAfterMs
  }
}
