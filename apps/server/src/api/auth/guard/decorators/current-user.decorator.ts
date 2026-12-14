import { createParamDecorator, type ExecutionContext } from "@nestjs/common"
import type { RequestWithUserId } from "../guard.types.js"

export const CurrentUser = createParamDecorator(
  (data: unknown, context: ExecutionContext): string => {
    const request = context.switchToHttp().getRequest<RequestWithUserId>()
    if (!request.userId)
      throw new Error("@CurrentUser() used on a route without authentication (is it @Public()?)")
    return request.userId
  },
)
