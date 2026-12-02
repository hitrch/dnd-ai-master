import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import type { Request } from "express"
import { Reflector } from "@nestjs/core"
import { IS_PUBLIC_KEY } from "./public.decorator.js"
import { JwtPayloadSchema, type RequestWithUserId } from "./guard.types.js"
import { z } from "zod"

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublicRoute = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublicRoute) return true

    const request = context.switchToHttp().getRequest<RequestWithUserId>()
    const token = this.extractBearerToken(request.headers.authorization)
    if (!token) throw new UnauthorizedException("Wrong token provided")

    let verifyResult: unknown
    try {
      verifyResult = await this.jwtService.verifyAsync(token)
    } catch {
      throw new UnauthorizedException("Invalid token")
    }

    const safeParseResult = JwtPayloadSchema.safeParse(verifyResult)
    if (!safeParseResult.success)
      throw new UnauthorizedException(`Failed to parse verification result`)

    request.userId = safeParseResult.data.sub
    return true
  }

  private extractBearerToken(authorization: string | undefined): string | undefined {
    const parts = authorization?.split(" ")
    if (!parts || parts.length !== 2 || parts[0].toLowerCase() !== "bearer") return undefined
    return parts[1]
  }
}
