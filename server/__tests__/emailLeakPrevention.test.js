'use strict';

/**
 * Dec 2 audit batch B6 (P2-5): email addresses and bearer values stop
 * leaking into logs and mail bodies.
 *
 * - Logs: 11 sites masked the raw address with maskEmail (login alerts,
 *   order notifications, property invites, launch status mail, member
 *   invites). The authController "Email changed" log was already masked
 *   in A4.
 * - Household invite mail no longer carries the ?invite= bearer token:
 *   the invitee accepts from the invitations list on /household.
 * - Investor/audit invite codes stay in the mail BY DESIGN (external
 *   invitees have no account and no in-app delivery; single-use, 7-day
 *   TTL, attempt-limited, hash-stored) — documented at both send sites.
 * - Step-up codes: the per-user SMTP path used to send HTML only, so a
 *   text-only client could not read the code. The SMTP branch now
 *   synthesizes the plain-text part from the HTML, like Resend does.
 */
jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const fs = require('fs');
const path = require('path');

const nodemailer = require('nodemailer');
const { send } = require('../services/emailService');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

describe('SMTP path carries a plain-text part (Dec 2 B6)', () => {
  const smtpConfig = { host: 'smtp.example.com', user: 'sender@example.com', pass: 'secret' };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('a step-up code sent without text still arrives as text', async () => {
    const sendMail = jest.fn().mockResolvedValue({ messageId: 'm1' });
    nodemailer.createTransport.mockReturnValue({ sendMail });
    await send({
      to: 'user@example.com',
      subject: 'Your OxSteed verification code',
      html: '<p>Your OxSteed verification code is: <strong>123456</strong></p><p>It expires in 10 minutes.</p>',
      smtpConfig,
    });
    expect(sendMail).toHaveBeenCalledTimes(1);
    const args = sendMail.mock.calls[0][0];
    expect(args.html).toContain('123456');
    expect(args.text).toContain('123456');
    expect(args.text).not.toContain('<strong>');
  });

  test('an explicit text part is kept verbatim', async () => {
    const sendMail = jest.fn().mockResolvedValue({ messageId: 'm2' });
    nodemailer.createTransport.mockReturnValue({ sendMail });
    await send({
      to: 'user@example.com',
      subject: 'Hi',
      html: '<p>Hi</p>',
      text: 'Hi there',
      smtpConfig,
    });
    expect(sendMail.mock.calls[0][0].text).toBe('Hi there');
  });
});

describe('no raw email address in logger calls; no household bearer token in mail (Dec 2 B6)', () => {
  function serverSources() {
    const out = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '__tests__') continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.js')) out.push(p);
      }
    };
    walk(path.join(REPO_ROOT, 'server'));
    return out;
  }

  test('logger calls never carry a full address (maskEmail or no address)', () => {
    const hits = [];
    for (const file of serverSources()) {
      const src = fs.readFileSync(file, 'utf8').replace(/\/\/.*$/gm, '');
      for (const [i, line] of src.split('\n').entries()) {
        if (!line.includes('logger.')) continue;
        // A raw address in a log object: email: <something>.email,
        // email: <var>email, or email: user.email. maskEmail(...) and
        // the email_sent/email_error status fields are fine.
        const m = line.match(/\bemail:\s*(maskEmail\()?([^,)}\s]+)/);
        if (m && !m[1] && !/email_sent|email_error/.test(m[2])) {
          hits.push(`${path.relative(REPO_ROOT, file)}:${i + 1}: ${line.trim().slice(0, 120)}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  test('household invite mail carries no bearer token', () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'server/controllers/householdController.js'), 'utf8');
    expect(src).not.toContain('/household?invite=');
    expect(src).toContain('/household to accept the invitation');
  });

  test('investor/audit invite codes are documented as deliberate, not accidental', () => {
    for (const rel of ['server/services/investorInvitationService.js', 'server/routes/auditRequests.js']) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      expect(src).toContain('stays in this email BY');
      expect(src).toContain('DESIGN');
      expect(src).toContain('no in-app delivery');
    }
  });
});
