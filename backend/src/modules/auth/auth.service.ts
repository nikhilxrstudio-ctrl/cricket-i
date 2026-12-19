import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

const SESSION_TTL_SECONDS = 3600; // 1 hour

export interface AuthTokenPayload {
  email: string;
  iat: number;
  exp: number;
}

@Injectable()
export class AuthService {
  private readonly allowedEmail: string;
  private readonly allowedPassword: string;
  private readonly secret: string;

  constructor(private readonly config: ConfigService) {
    this.allowedEmail = (this.config.get<string>('AUTH_EMAIL') || 'nikhilboghani21@gmail.com').trim().toLowerCase();
    this.allowedPassword = this.config.get<string>('AUTH_PASSWORD') || '#Nikhil@12';
    this.secret = this.config.get<string>('AUTH_SECRET') || 'cricket-intelligence-session-secret-2026';
  }

  private signPayload(payload: AuthTokenPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  private constantTimeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  }

  login(email: string, password: string) {
    const normalizedEmail = (email || '').trim().toLowerCase();
    const emailOk = this.constantTimeEqual(normalizedEmail, this.allowedEmail);
    const passOk = this.constantTimeEqual(password || '', this.allowedPassword);

    if (!emailOk || !passOk) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + SESSION_TTL_SECONDS;
    const token = this.signPayload({ email: this.allowedEmail, iat, exp });

    return {
      token,
      email: this.allowedEmail,
      issuedAt: new Date(iat * 1000).toISOString(),
      expiresAt: new Date(exp * 1000).toISOString(),
      expiresInSeconds: SESSION_TTL_SECONDS,
    };
  }

  verifyToken(token: string): AuthTokenPayload {
    if (!token || !token.includes('.')) {
      throw new UnauthorizedException('Missing or invalid session token.');
    }
    const [encoded, sig] = token.split('.');
    const expectedSig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    if (!this.constantTimeEqual(sig, expectedSig)) {
      throw new UnauthorizedException('Invalid session signature.');
    }

    let payload: AuthTokenPayload;
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthTokenPayload;
    } catch {
      throw new UnauthorizedException('Malformed session token.');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || nowSec >= payload.exp) {
      throw new UnauthorizedException('Session expired after 1 hour. Please sign in again.');
    }
    return payload;
  }
}
