import { Injectable } from '@nestjs/common';
import { maskEmail } from '@attendpro/shared';
import nodemailer from 'nodemailer';
import { logSafe } from '../common/safe-logger.js';

export interface OutboxMessage {
  id: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  category: 'invite' | 'password_reset' | 'student_otp' | 'lockout_alert';
  sentAt: string;
}

@Injectable()
export class MailService {
  private readonly capturedMessages: OutboxMessage[] = [];

  private get mode(): 'smtp' | 'capture' {
    return process.env.EMAIL_TRANSPORT === 'capture' ? 'capture' : 'smtp';
  }

  getCapturedMessages(): OutboxMessage[] {
    return [...this.capturedMessages];
  }

  clearCapturedMessages(): void {
    this.capturedMessages.length = 0;
  }

  private async deliver(msg: Omit<OutboxMessage, 'id' | 'sentAt'>): Promise<void> {
    const record: OutboxMessage = {
      ...msg,
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
      sentAt: new Date().toISOString(),
    };

    if (this.mode === 'capture') {
      this.capturedMessages.push(record);
      logSafe('info', 'mail.captured', {
        category: msg.category,
        to: maskEmail(msg.to),
      });
      return;
    }

    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'localhost',
      port: Number(process.env.SMTP_PORT || '1025'),
      secure: false,
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM || 'noreply@attendpro.local',
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });

    this.capturedMessages.push(record);
    logSafe('info', 'mail.smtp_sent', {
      category: msg.category,
      to: maskEmail(msg.to),
    });
  }

  async sendInviteEmail(params: {
    to: string;
    fullName: string;
    activationUrl: string;
    expiresHours: number;
  }): Promise<void> {
    await this.deliver({
      category: 'invite',
      to: params.to,
      subject: 'AttendPro account activation invitation',
      text: [
        `Hello ${params.fullName},`,
        '',
        `You have been invited to AttendPro. Activate your account using the single-use link below within ${params.expiresHours} hours:`,
        params.activationUrl,
        '',
        'If you did not expect this invitation, contact your institution administrator.',
      ].join('\n'),
    });
  }

  async sendPasswordResetEmail(params: {
    to: string;
    fullName: string;
    resetUrl: string;
    expiresMinutes: number;
  }): Promise<void> {
    await this.deliver({
      category: 'password_reset',
      to: params.to,
      subject: 'AttendPro password reset request',
      text: [
        `Hello ${params.fullName},`,
        '',
        `Use this single-use link within ${params.expiresMinutes} minutes to reset your password:`,
        params.resetUrl,
        '',
        'All active sessions will be signed out when the password is reset.',
      ].join('\n'),
    });
  }

  async sendStudentOtpEmail(params: {
    to: string;
    fullName: string;
    otpCode: string;
    expiresMinutes: number;
  }): Promise<void> {
    await this.deliver({
      category: 'student_otp',
      to: params.to,
      subject: 'AttendPro one-time verification code',
      text: [
        `Hello ${params.fullName},`,
        '',
        `Your 6-digit one-time verification code is: ${params.otpCode}`,
        `It expires in ${params.expiresMinutes} minutes and allows at most 5 attempts.`,
        'Note: Development delivery uses email/Mailpit only; SMS/WhatsApp providers are unconfigured in release 1 dev.',
      ].join('\n'),
    });
  }

  async sendLockoutAlertEmail(params: {
    to: string;
    fullName: string;
    lockedUntilIso: string;
    failedAttempts: number;
  }): Promise<void> {
    await this.deliver({
      category: 'lockout_alert',
      to: params.to,
      subject: 'AttendPro security alert: account temporarily locked',
      text: [
        `Hello ${params.fullName},`,
        '',
        `Your AttendPro account was locked for 15 minutes after ${params.failedAttempts} consecutive failed sign-in attempts.`,
        `Lockout expires at: ${params.lockedUntilIso}.`,
        'If this was not you, reset your password and notify your department or system administrator.',
      ].join('\n'),
    });
  }
}
