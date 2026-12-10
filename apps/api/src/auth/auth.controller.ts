import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { getRoleHomePath } from '@attendpro/domain';
import {
  ActivateInviteRequestSchema,
  ChangePasswordRequestSchema,
  ForgotPasswordRequestSchema,
  LoginRequestSchema,
  MfaVerifyRequestSchema,
  OtpRequestSchema,
  OtpVerifyRequestSchema,
  ResetPasswordRequestSchema,
  RoleSwitchRequestSchema,
  maskEmail,
} from '@attendpro/shared';
import type { Request, Response } from 'express';
import { ZodType } from 'zod';
import { CryptoService } from '../security/crypto.service.js';
import { AuthService } from './auth.service.js';
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from './auth.types.js';
import { AllowPendingMfa, Public } from './decorators.js';

function parseBody<T>(schema: ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
    });
  }
  return result.data;
}

function cookieOptions(httpOnly: boolean) {
  return {
    httpOnly,
    sameSite: 'lax' as const,
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
  };
}

function summarizeClient(req: Request): string {
  const ua = req.header('user-agent') || 'unknown-client';
  return ua.slice(0, 80);
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly crypto: CryptoService,
  ) {}

  @Public()
  @Get('csrf')
  getCsrf(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const existing = (req.cookies as Record<string, string | undefined> | undefined)?.[
      CSRF_COOKIE_NAME
    ];
    const token = existing || this.crypto.generateToken(24);
    res.cookie(CSRF_COOKIE_NAME, token, cookieOptions(false));
    return { csrfToken: token };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parseBody(LoginRequestSchema, rawBody);
    const result = await this.authService.login(
      body,
      summarizeClient(req),
      req.ip || '127.0.0.1',
      req.correlationId || 'login',
    );
    res.cookie(SESSION_COOKIE_NAME, result.cookies.rawSessionToken, cookieOptions(true));
    res.cookie(CSRF_COOKIE_NAME, result.cookies.csrfToken, cookieOptions(false));
    return result.payload;
  }

  @AllowPendingMfa()
  @Get('me')
  me(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const auth = req.auth!;
    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    if (!cookies[CSRF_COOKIE_NAME]) {
      res.cookie(CSRF_COOKIE_NAME, this.crypto.generateToken(24), cookieOptions(false));
    }
    return {
      user: {
        id: auth.userId,
        institutionalId: auth.institutionalId,
        fullName: auth.fullName,
        emailMasked: auth.email ? maskEmail(auth.email) : null,
      },
      activeRole: auth.activeRole,
      availableRoles: auth.availableRoles,
      mfaEnabled: auth.mfaEnabled,
      mfaSatisfied: auth.mfaSatisfied,
      redirectTo: getRoleHomePath(auth.activeRole),
    };
  }

  @AllowPendingMfa()
  @Post('mfa/verify')
  @HttpCode(200)
  async verifyMfa(
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parseBody(MfaVerifyRequestSchema, rawBody);
    const result = await this.authService.verifyMfa(
      req.auth!,
      body,
      req.correlationId || 'mfa-verify',
    );
    res.cookie(SESSION_COOKIE_NAME, result.cookies.rawSessionToken, cookieOptions(true));
    res.cookie(CSRF_COOKIE_NAME, result.cookies.csrfToken, cookieOptions(false));
    return result.payload;
  }

  @AllowPendingMfa()
  @Post('mfa/setup')
  @HttpCode(200)
  setupMfa(@Req() req: Request) {
    return this.authService.setupMfa(req.auth!, req.correlationId || 'mfa-setup');
  }

  @AllowPendingMfa()
  @Post('mfa/enable')
  @HttpCode(200)
  async enableMfa(
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parseBody(MfaVerifyRequestSchema, rawBody);
    if (!body.code) {
      throw new BadRequestException({ code: 'CODE_REQUIRED', message: '6-digit TOTP code required.' });
    }
    const result = await this.authService.enableMfa(
      req.auth!,
      body.code,
      req.correlationId || 'mfa-enable',
    );
    res.cookie(SESSION_COOKIE_NAME, result.cookies.rawSessionToken, cookieOptions(true));
    res.cookie(CSRF_COOKIE_NAME, result.cookies.csrfToken, cookieOptions(false));
    return {
      status: 'AUTHENTICATED',
      recoveryCodes: result.recoveryCodes,
      redirectTo: result.redirectTo,
    };
  }

  @Post('mfa/disable')
  @HttpCode(200)
  disableMfa(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseBody(MfaVerifyRequestSchema, rawBody);
    if (!body.code) {
      throw new BadRequestException({ code: 'CODE_REQUIRED', message: '6-digit TOTP code required.' });
    }
    return this.authService.disableMfa(
      req.auth!,
      body.code,
      req.correlationId || 'mfa-disable',
    );
  }

  @Post('mfa/recovery-codes/regenerate')
  @HttpCode(200)
  regenerateRecoveryCodes(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseBody(MfaVerifyRequestSchema, rawBody);
    if (!body.code) {
      throw new BadRequestException({ code: 'CODE_REQUIRED', message: '6-digit TOTP code required.' });
    }
    return this.authService.regenerateRecoveryCodes(
      req.auth!,
      body.code,
      req.correlationId || 'mfa-regen',
    );
  }

  @Post('role-switch')
  @HttpCode(200)
  async switchRole(
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parseBody(RoleSwitchRequestSchema, rawBody);
    const result = await this.authService.switchRole(
      req.auth!,
      body.role,
      req.correlationId || 'role-switch',
    );
    res.cookie(SESSION_COOKIE_NAME, result.cookies.rawSessionToken, cookieOptions(true));
    res.cookie(CSRF_COOKIE_NAME, result.cookies.csrfToken, cookieOptions(false));
    return {
      activeRole: result.activeRole,
      redirectTo: result.redirectTo,
    };
  }

  @Public()
  @Post('activate/:token')
  @HttpCode(200)
  activate(
    @Param('token') token: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseBody(ActivateInviteRequestSchema, rawBody);
    return this.authService.activateAccount(
      token,
      body.password,
      req.correlationId || 'activate',
    );
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseBody(ForgotPasswordRequestSchema, rawBody);
    return this.authService.forgotPassword(
      body.identifier,
      req.ip || '127.0.0.1',
      req.correlationId || 'forgot-password',
    );
  }

  @Public()
  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseBody(ResetPasswordRequestSchema, rawBody);
    return this.authService.resetPassword(
      body.token,
      body.newPassword,
      req.correlationId || 'reset-password',
    );
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parseBody(ChangePasswordRequestSchema, rawBody);
    const result = await this.authService.changePassword(
      req.auth!,
      body.currentPassword,
      body.newPassword,
      req.correlationId || 'change-password',
    );
    res.cookie(SESSION_COOKIE_NAME, result.cookies.rawSessionToken, cookieOptions(true));
    res.cookie(CSRF_COOKIE_NAME, result.cookies.csrfToken, cookieOptions(false));
    return { changed: true };
  }

  @Public()
  @Post('otp/request')
  @HttpCode(200)
  requestOtp(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseBody(OtpRequestSchema, rawBody);
    return this.authService.requestStudentOtp(
      body.identifier,
      req.ip || '127.0.0.1',
      req.correlationId || 'otp-request',
    );
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  async verifyOtp(
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parseBody(OtpVerifyRequestSchema, rawBody);
    const result = await this.authService.verifyStudentOtp(
      body.identifier,
      body.code,
      summarizeClient(req),
      req.ip || '127.0.0.1',
      req.correlationId || 'otp-verify',
    );
    res.cookie(SESSION_COOKIE_NAME, result.cookies.rawSessionToken, cookieOptions(true));
    res.cookie(CSRF_COOKIE_NAME, result.cookies.csrfToken, cookieOptions(false));
    return result.payload;
  }

  @Get('sessions')
  listSessions(@Req() req: Request) {
    return this.authService.listSessions(req.auth!);
  }

  @Delete('sessions/:id')
  @HttpCode(200)
  async revokeSession(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    await this.authService.revokeSession(req.auth!, id, req.correlationId || 'revoke-session');
    return { revoked: true };
  }

  @Post('logout-others')
  @HttpCode(200)
  async logoutOthers(@Req() req: Request) {
    const count = await this.authService.revokeOtherSessions(
      req.auth!,
      req.correlationId || 'logout-others',
    );
    return { revokedCount: count };
  }

  @AllowPendingMfa()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.authService.logout(req.auth!, req.correlationId || 'logout');
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.clearCookie(CSRF_COOKIE_NAME, { path: '/' });
    return { loggedOut: true };
  }
}
