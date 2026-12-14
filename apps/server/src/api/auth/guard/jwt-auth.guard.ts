import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { JwtService } from "@nestjs/jwt"
import { Reflector } from "@nestjs/core"
import { IS_PUBLIC_KEY } from "./decorators/public.decorator.js"
import { INVALID_ACCESS_TOKEN, JwtPayloadSchema, type RequestWithUserId } from "./guard.types.js"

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
    if (!token) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    let verifyResult: unknown
    try {
      verifyResult = await this.jwtService.verifyAsync(token)
    } catch {
      throw new UnauthorizedException(INVALID_ACCESS_TOKEN)
    }

    const safeParseResult = JwtPayloadSchema.safeParse(verifyResult)
    if (!safeParseResult.success) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    request.userId = safeParseResult.data.sub
    return true
  }

  private extractBearerToken(authorization: string | undefined): string | undefined {
    if (!authorization) return undefined
    const parts = authorization.split(" ")
    const [authMethod, token] = parts
    if (parts.length !== 2 || !authMethod || !token || authMethod.toLowerCase() !== "bearer")
      return undefined
    return token
  }
}
