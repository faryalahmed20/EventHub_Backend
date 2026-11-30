const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const { db, User, RefreshToken, PasswordResetToken } = require('./db');
const config = require('./config');
const { ensure, hash, random, userView, logger } = require('./lib');
const mailer = nodemailer.createTransport({ host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURE === 'true', ...(config.SMTP_USER ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } } : {}), connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000 });
// Precomputed dummy hash keeps unknown-user password checks comparable in cost.
const dummyHash = bcrypt.hashSync('not-a-real-password', config.BCRYPT_ROUNDS);
async function issue(user, transaction, familyId = randomUUID()) {
  const raw = random();
  const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_DAYS * 86400000);
  const token = await RefreshToken.create({ userId: user.id, tokenHash: hash(raw), familyId, expiresAt }, { transaction });
  const accessToken = jwt.sign({ role: user.role, sid: familyId }, config.JWT_SECRET, { algorithm: 'HS256', subject: user.id, issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE, expiresIn: config.ACCESS_TOKEN_MINUTES * 60 });
  return { token, response: { user: userView(user), accessToken, refreshToken: raw, tokenType: 'Bearer', expiresIn: config.ACCESS_TOKEN_MINUTES * 60, refreshExpiresAt: expiresAt } };
}
async function authenticate(req, res, next) {
  try {
    const header = req.get('Authorization');
    ensure(header && /^Bearer \S+$/.test(header), 401, 'UNAUTHORIZED', 'Bearer access token required');
    let payload;
    try { payload = jwt.verify(header.slice(7), config.JWT_SECRET, { algorithms: ['HS256'], issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE }); } catch { ensure(false, 401, 'UNAUTHORIZED', 'Invalid or expired access token'); }
    ensure(typeof payload.sub === 'string' && typeof payload.sid === 'string' && /^[0-9a-f-]{36}$/i.test(payload.sub) && /^[0-9a-f-]{36}$/i.test(payload.sid), 401, 'UNAUTHORIZED', 'Invalid access token');
    const user = await User.findByPk(payload.sub);
    ensure(user?.isActive, 401, 'UNAUTHORIZED', 'Session unavailable');
    const active = await RefreshToken.findOne({ where: { userId: user.id, familyId: payload.sid, revokedAt: null, expiresAt: { [Op.gt]: new Date() } } });
    ensure(active, 401, 'UNAUTHORIZED', 'Session revoked');
    req.user = user; next();
  } catch (error) { next(error); }
}
async function revokeAll(userId, transaction) { await RefreshToken.update({ revokedAt: new Date() }, { where: { userId, revokedAt: null }, transaction }); }
const auth = {
  async register({ body }) {
    return db.transaction(async transaction => {
      const user = await User.create({ ...body, passwordHash: await bcrypt.hash(body.password, config.BCRYPT_ROUNDS) }, { transaction });
      return (await issue(user, transaction)).response;
    });
  },
  async login({ body }) {
    return db.transaction(async transaction => {
      const user = await User.findOne({ where: { email: body.email }, transaction, lock: transaction.LOCK.UPDATE });
      const valid = await bcrypt.compare(body.password, user?.passwordHash || dummyHash);
      ensure(valid && user?.isActive && user.role === body.role, 401, 'INVALID_CREDENTIALS', 'Invalid email, password, or selected role');
      return (await issue(user, transaction)).response;
    });
  },
  async refresh({ body }) {
    const found = await RefreshToken.findOne({ where: { tokenHash: hash(body.refreshToken) } });
    ensure(found, 401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
    const result = await db.transaction(async transaction => {
      const user = await User.findByPk(found.userId, { transaction, lock: transaction.LOCK.UPDATE });
      const token = await RefreshToken.findByPk(found.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (token.revokedAt) {
        await RefreshToken.update({ revokedAt: new Date() }, { where: { familyId: token.familyId, revokedAt: null }, transaction });
        return null; // Commit reuse revocation before returning an error.
      }
      if (!user.isActive || token.expiresAt <= new Date()) return null;
      const next = await issue(user, transaction, token.familyId);
      await token.update({ revokedAt: new Date(), replacedByTokenId: next.token.id }, { transaction });
      return next.response;
    });
    ensure(result, 401, 'INVALID_REFRESH_TOKEN', 'Refresh token expired, revoked, or reused; sign in again');
    return result;
  },
  async logout({ body }) {
    const token = await RefreshToken.findOne({ where: { tokenHash: hash(body.refreshToken) } });
    if (token) await db.transaction(async transaction => {
      await User.findByPk(token.userId, { transaction, lock: transaction.LOCK.UPDATE });
      await RefreshToken.update({ revokedAt: new Date() }, { where: { familyId: token.familyId, revokedAt: null }, transaction });
    });
    return { message: 'Logged out' };
  },
  async forgot({ body }) {
    const raw = random();
    const user = await db.transaction(async transaction => {
      const user = await User.findOne({ where: { email: body.email, isActive: true }, transaction, lock: transaction.LOCK.UPDATE });
      if (!user) return null;
      await PasswordResetToken.update({ usedAt: new Date() }, { where: { userId: user.id, usedAt: null }, transaction });
      await PasswordResetToken.create({ userId: user.id, tokenHash: hash(raw), expiresAt: new Date(Date.now() + 1800000) }, { transaction });
      return user;
    });
    if (user) {
      const url = new URL(config.PASSWORD_RESET_URL); url.searchParams.set('token', raw);
      try { await mailer.sendMail({ from: config.SMTP_FROM, to: user.email, subject: 'Reset your EventHub password', text: `Reset your password within 30 minutes: ${url.toString()}\nIf you did not request this, ignore this email.` }); }
      catch { logger.warn({ code: 'SMTP_DELIVERY_FAILED' }, 'Password reset email could not be delivered'); }
    }
    return { message: 'If the account exists, a password reset email will be sent' };
  },
  async reset({ body }) {
    const found = await PasswordResetToken.findOne({ where: { tokenHash: hash(body.token) } });
    ensure(found, 400, 'INVALID_RESET_TOKEN', 'Invalid or expired reset token');
    await db.transaction(async transaction => {
      const user = await User.findByPk(found.userId, { transaction, lock: transaction.LOCK.UPDATE });
      const token = await PasswordResetToken.findByPk(found.id, { transaction, lock: transaction.LOCK.UPDATE });
      ensure(user.isActive && !token.usedAt && token.expiresAt > new Date(), 400, 'INVALID_RESET_TOKEN', 'Invalid or expired reset token');
      await user.update({ passwordHash: await bcrypt.hash(body.password, config.BCRYPT_ROUNDS) }, { transaction });
      await PasswordResetToken.update({ usedAt: new Date() }, { where: { userId: user.id, usedAt: null }, transaction });
      await revokeAll(user.id, transaction);
    });
    return { message: 'Password reset; sign in again' };
  },
  async profile({ body, user }) { await user.update(body); return userView(user); },
  async password({ body, user }) {
    await db.transaction(async transaction => {
      const locked = await User.findByPk(user.id, { transaction, lock: transaction.LOCK.UPDATE });
      ensure(await bcrypt.compare(body.currentPassword, locked.passwordHash), 401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
      await locked.update({ passwordHash: await bcrypt.hash(body.newPassword, config.BCRYPT_ROUNDS) }, { transaction });
      await revokeAll(user.id, transaction);
      await PasswordResetToken.update({ usedAt: new Date() }, { where: { userId: user.id, usedAt: null }, transaction });
    });
    return { message: 'Password updated; sign in again' };
  }
};
module.exports = { auth, authenticate, mailer };
