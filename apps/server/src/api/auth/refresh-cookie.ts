import type { CookieOptions } from "express"

export const REFRESH_COOKIE_NAME = "refresh_token"
export const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/auth",
}
export const REFRESH_COOKIE_HEADERS = {
  "Set-Cookie": {
    schema: { type: "string" },
    description:
      "Sets the refresh_token cookie: HttpOnly, Secure, SameSite=Strict, Path=/auth; lifetime is REFRESH_TOKEN_EXPIRES_IN_DAYS",
  },
}
export const LOGOUT_HEADERS = {
  "Set-Cookie": {
    schema: { type: "string" },
    description: "Clears the refresh_token cookie",
  },
}
