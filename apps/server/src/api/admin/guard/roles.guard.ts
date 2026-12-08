import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common"
import { Reflector } from "@nestjs/core"
import { INVALID_ACCESS_TOKEN, type RequestWithUserId } from "../../auth/guard/guard.types.js"
import { UsersService } from "../../users/users.service.js"
import { ROLES_KEY } from "./roles.decorator.js"
import type { UserRole } from "@dnd/shared"

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly usersService: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (!roles || roles.length === 0) return true

    const request = context.switchToHttp().getRequest<RequestWithUserId>()
    const userId = request.userId
    if (!userId)
      throw new Error("@Roles() used on a route without authentication (is it @Public()?)")

    const user = await this.usersService.findUserById(userId)
    if (!user) throw new UnauthorizedException(INVALID_ACCESS_TOKEN)

    if (roles.includes(user.role)) return true
    throw new ForbiddenException("Insufficient role")
  }
}
