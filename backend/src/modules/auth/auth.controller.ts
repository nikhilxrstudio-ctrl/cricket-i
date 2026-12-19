import { Body, Controller, Get, Headers, Post, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() body: { email?: string; password?: string }) {
    return this.authService.login(body?.email ?? '', body?.password ?? '');
  }

  @Get('me')
  me(@Headers('authorization') authHeader?: string) {
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      throw new UnauthorizedException('Authorization bearer token required.');
    }
    const payload = this.authService.verifyToken(token);
    return {
      authenticated: true,
      email: payload.email,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
      remainingSeconds: Math.max(0, payload.exp - Math.floor(Date.now() / 1000)),
    };
  }

  @Post('logout')
  logout() {
    return { ok: true };
  }
}
