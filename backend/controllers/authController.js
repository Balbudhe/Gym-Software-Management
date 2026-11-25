const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const asyncHandler = require('../utils/asyncHandler');
const { uniqueSlug } = require('../utils/slug');
const { sendPasswordResetEmail } = require('../services/emailService');
const { attendanceDateKey } = require('../services/attendanceService');
const { getPrisma } = require('../config/prisma');

const signToken = (user, gymId) =>
  jwt.sign(
    {
      userId: String(user.id || user._id),
      gymId: String(gymId),
      role: user.role,
      branchId: user.branchId ? String(user.branchId) : null,
      trainerId: user.trainerId ? String(user.trainerId) : null,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );

const publicUser = (user, gym, extra = {}) => ({
  id: user.id || user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  branchId: user.branchId || null,
  trainerId: user.trainerId || null,
  gymId: gym.id || gym._id,
  gymName: gym.name,
  gymSlug: gym.slug,
  paymentsEnabled: Boolean(gym.paymentsEnabled),
  ...extra,
});

exports.signup = asyncHandler(async (req, res) => {
  const { name, ownerName, email, phone, password } = req.body;
  if (!name || !ownerName || !email || !password) {
    return res.status(400).json({ message: 'Gym name, owner name, email and password are required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters' });
  }

  const prisma = getPrisma();
  const normalizedEmail = String(email).toLowerCase();

  const existing = await prisma.gym.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    return res.status(409).json({ message: 'A gym with this email already exists' });
  }

  const slug = await uniqueSlug(name, async (candidate) => {
    const hit = await prisma.gym.findUnique({ where: { slug: candidate } });
    return Boolean(hit);
  });

  const hashed = await bcrypt.hash(password, 10);

  const result = await prisma.$transaction(async (tx) => {
    const gym = await tx.gym.create({
      data: {
        name,
        slug,
        ownerName,
        email: normalizedEmail,
        phone: phone || null,
        status: 'active',
      },
    });

    const mainBranch = await tx.branch.create({
      data: {
        gymId: gym.id,
        name: 'Main Branch',
        branchCode: 'BR001',
        status: 'active',
      },
    });

    const owner = await tx.user.create({
      data: {
        gymId: gym.id,
        name: ownerName,
        email: normalizedEmail,
        password: hashed,
        role: 'OWNER',
        branchId: null,
        trainerId: null,
        isActive: true,
      },
    });

    await tx.membershipPlan.createMany({
      data: [
        {
          gymId: gym.id,
          name: 'Monthly',
          durationValue: 1,
          durationUnit: 'month',
          price: 1500,
          description: '1 month access',
          status: 'active',
        },
        {
          gymId: gym.id,
          name: 'Quarterly',
          durationValue: 3,
          durationUnit: 'month',
          price: 4000,
          description: '3 months access',
          status: 'active',
        },
        {
          gymId: gym.id,
          name: 'Yearly',
          durationValue: 1,
          durationUnit: 'year',
          price: 14000,
          description: '12 months access',
          status: 'active',
        },
      ],
    });

    await tx.auditLog.create({
      data: {
        gymId: gym.id,
        actorUserId: owner.id,
        actorRole: 'OWNER',
        action: 'GYM_SIGNUP',
        entity: 'Gym',
        entityId: gym.id,
        meta: { branchId: mainBranch.id },
      },
    });

    return { gym, owner, mainBranch };
  });

  const token = signToken(result.owner, result.gym.id);
  res.status(201).json({
    token,
    user: publicUser(result.owner, result.gym, { defaultBranchId: result.mainBranch.id }),
  });
});

const findAccountByEmail = async (email) => {
  const normalizedEmail = String(email || '').toLowerCase().trim();
  if (!normalizedEmail) return null;

  const prisma = getPrisma();

  const ownerGym = await prisma.gym.findFirst({
    where: { email: normalizedEmail, status: 'active' },
  });
  if (ownerGym) {
    const user = await prisma.user.findFirst({
      where: { gymId: ownerGym.id, email: normalizedEmail, isActive: true },
    });
    if (user) return { gym: ownerGym, user };
  }

  const users = await prisma.user.findMany({
    where: { email: normalizedEmail, isActive: true },
    include: { gym: true },
  });
  const hit = users.find((u) => u.gym?.status === 'active');
  if (!hit) return null;
  return { gym: hit.gym, user: hit };
};

exports.login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required' });
  }

  const account = await findAccountByEmail(email);
  if (!account || !account.user.isActive) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  const { gym, user } = account;
  const ok = await bcrypt.compare(password, user.password);
  if (!ok) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  const prisma = getPrisma();
  await prisma.user.update({
    where: { id: user.id },
    data: { lastLogin: new Date() },
  });

  let branchName = null;
  if (user.branchId) {
    const branch = await prisma.branch.findFirst({
      where: { id: user.branchId, gymId: gym.id },
    });
    branchName = branch?.name || null;
  }

  const token = signToken(user, gym.id);
  res.json({
    token,
    user: publicUser(user, gym, { branchName }),
  });
});

exports.logout = asyncHandler(async (req, res) => {
  if (req.user.role === 'TRAINER' && req.user.trainerId) {
    const openShift = await req.prisma.trainerAttendance.findFirst({
      where: {
        gymId: req.user.gymId,
        trainerId: req.user.trainerId,
        date: attendanceDateKey(),
        checkInTime: { not: null },
        checkOutTime: null,
      },
    });
    if (openShift) {
      return res.status(409).json({
        message: 'Check out before logging out. Location tracking stays on until you check out.',
        onShift: true,
      });
    }
  }
  res.json({ ok: true });
});

exports.me = asyncHandler(async (req, res) => {
  const user = await req.prisma.user.findFirst({
    where: { id: req.user.userId, gymId: req.user.gymId },
  });
  if (!user) return res.status(404).json({ message: 'User not found' });

  let branchName = null;
  if (user.branchId) {
    const branch = await req.prisma.branch.findFirst({
      where: { id: user.branchId, gymId: req.user.gymId },
    });
    branchName = branch?.name || null;
  }

  res.json({ user: publicUser(user, req.gym, { branchName }) });
});

exports.changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword || newPassword.length < 8) {
    return res.status(400).json({ message: 'Current password and a new password (8+ characters) are required' });
  }

  const user = await req.prisma.user.findFirst({
    where: { id: req.user.userId, gymId: req.user.gymId },
  });
  if (!user) return res.status(404).json({ message: 'User not found' });

  const ok = await bcrypt.compare(currentPassword, user.password);
  if (!ok) return res.status(400).json({ message: 'Current password is incorrect' });

  await req.prisma.user.update({
    where: { id: user.id },
    data: { password: await bcrypt.hash(newPassword, 10) },
  });
  res.json({ message: 'Password updated' });
});

exports.forgotPassword = asyncHandler(async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ message: 'Email is required' });
  }

  const genericMessage =
    'If an account exists for that email, a password reset link has been sent.';

  const account = await findAccountByEmail(email);
  if (!account || !account.user?.isActive) {
    return res.json({ message: genericMessage });
  }

  const { gym, user } = account;

  const resetToken = jwt.sign(
    {
      purpose: 'password_reset',
      userId: String(user.id),
      gymId: String(gym.id),
      email: user.email,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.RESET_TOKEN_EXPIRES_IN || '1h' }
  );

  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
  const resetUrl = `${frontendUrl}/reset-password?token=${encodeURIComponent(resetToken)}`;

  await sendPasswordResetEmail({
    to: user.email,
    name: user.name,
    resetUrl,
  });

  res.json({ message: genericMessage });
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.body;
  if (!token || !newPassword) {
    return res.status(400).json({ message: 'Reset token and new password are required' });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ message: 'Password must be at least 8 characters' });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(400).json({ message: 'Reset link is invalid or has expired' });
  }

  if (payload.purpose !== 'password_reset' || !payload.userId || !payload.gymId) {
    return res.status(400).json({ message: 'Reset link is invalid or has expired' });
  }

  const prisma = getPrisma();
  const gym = await prisma.gym.findUnique({ where: { id: payload.gymId } });
  if (!gym || gym.status !== 'active') {
    return res.status(400).json({ message: 'Reset link is invalid or has expired' });
  }

  const user = await prisma.user.findFirst({
    where: { id: payload.userId, gymId: gym.id },
  });
  if (!user || !user.isActive) {
    return res.status(400).json({ message: 'Reset link is invalid or has expired' });
  }

  if (payload.email && String(payload.email).toLowerCase() !== String(user.email).toLowerCase()) {
    return res.status(400).json({ message: 'Reset link is invalid or has expired' });
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { password: await bcrypt.hash(newPassword, 10) },
  });

  await prisma.auditLog.create({
    data: {
      gymId: gym.id,
      actorUserId: user.id,
      actorRole: user.role,
      action: 'PASSWORD_RESET',
      entity: 'User',
      entityId: user.id,
    },
  });

  res.json({ message: 'Password updated successfully. You can sign in now.' });
});
