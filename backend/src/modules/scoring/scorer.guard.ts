import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class ScorerGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const expected = (this.config.get<string>('SCORER_API_KEY') || '').trim();
    if (!expected) {
      throw new UnauthorizedException('SCORER_API_KEY is not configured in backend/.env');
    }
    const provided = req.headers['x-scorer-key'];
    const token = Array.isArray(provided) ? provided[0] : provided;
    if (!token || token.trim() !== expected) {
      throw new UnauthorizedException('Invalid or missing x-scorer-key header');
    }
    return true;
  }
}
