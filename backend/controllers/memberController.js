const asyncHandler = require('../utils/asyncHandler');
const { parsePagination, paginated } = require('../utils/pagination');
const { nextMemberCode } = require('../utils/codes');
const { startOfDay, addDays } = require('../utils/dates');
const {
  expiryFilter,
  calculateExpiry,
  computeMembershipStatus,
  daysExpired,
  daysUntilExpiry,
} = require('../services/membershipService');
const { toPublicPath } = require('../config/cloudStorage');
const { createMembershipPayment } = require('../services/paymentService');
const { sendMembershipReminder } = require('../services/membershipReminderService');
const { toApi, toApiList } = require('../utils/serialize');

const digitsOnly = (value) => String(value || '').replace(/\D/g, '');

const toLocalMobile = (phone) => {
  const digits = digitsOnly(phone);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
};

const memberInclude = {
  branch: { select: { id: true, name: true, branchCode: true, city: true } },
  createdByTrainer: { select: { id: true, name: true, branchId: true } },
  assignedTrainer: { select: { id: true, name: true, branchId: true } },
  membership: {
    include: {
      membershipPlan: {
        select: { id: true, name: true, durationValue: true, durationUnit: true, price: true },
      },
    },
  },
};

const findMemberByPhone = async (prisma, gymId, phone, excludeId = null) => {
  const local = toLocalMobile(phone);
  if (!local || local.length < 10) return null;
  const candidates = await prisma.member.findMany({
    where: {
      gymId,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
      phone: { contains: local.slice(-10) },
    },
    include: memberInclude,
  });
  return (
    candidates.find((m) => toLocalMobile(m.phone).endsWith(local) || toLocalMobile(m.phone) === local) ||
    null
  );
};

const findMemberByEmail = async (prisma, gymId, email, excludeId = null) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  return prisma.member.findFirst({
    where: {
      gymId,
      email: normalized,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
    },
    include: memberInclude,
  });
};

const assertUniqueContact = async (req, { phone, email, excludeId = null }) => {
  const [byPhone, byEmail] = await Promise.all([
    phone ? findMemberByPhone(req.prisma, req.user.gymId, phone, excludeId) : null,
    email ? findMemberByEmail(req.prisma, req.user.gymId, email, excludeId) : null,
  ]);

  if (byPhone || byEmail) {
    const same =
      byPhone && byEmail && String(byPhone.id) === String(byEmail.id) ? byPhone : null;
    const error = new Error(
      same
        ? `Member already exists (${same.memberCode} · ${same.name}). Do not add again.`
        : byPhone && byEmail
          ? `Phone belongs to ${byPhone.name} (${byPhone.memberCode}) and email belongs to ${byEmail.name} (${byEmail.memberCode}). Do not add again.`
          : byPhone
            ? `Mobile already used by ${byPhone.name} (${byPhone.memberCode}). Do not add again.`
            : `Email already used by ${byEmail.name} (${byEmail.memberCode}). Do not add again.`
    );
    error.status = 409;
    error.payload = {
      byPhone: byPhone ? toApi(byPhone) : null,
      byEmail: byEmail ? toApi(byEmail) : null,
    };
    throw error;
  }
};

const buildMemberQuery = (req) => {
  const q = { gymId: req.user.gymId, ...req.branchFilter };
  if (req.query.createdByTrainerId) q.createdByTrainerId = req.query.createdByTrainerId;
  if (req.query.assignedTrainerId) q.assignedTrainerId = req.query.assignedTrainerId;
  if (req.query.status === 'inactive') q.status = 'inactive';
  else if (req.query.status) {
    Object.assign(q, expiryFilter(req.query.status, req.query.expiringDays));
    if (q.status && typeof q.status === 'object' && q.status.not) {
      // keep prisma not filter
    } else if (!q.status) {
      q.status = { not: 'inactive' };
    } else if (typeof q.status === 'string') {
      // explicit status from expiryFilter active includes not inactive already
    } else {
      q.status = { not: 'inactive' };
    }
  }
  if (req.query.expiredSince) {
    const days = Number(req.query.expiredSince) || 0;
    const cutoff = startOfDay(addDays(new Date(), -days));
    q.expiryDate = {
      ...(typeof q.expiryDate === 'object' ? q.expiryDate : {}),
      lte: cutoff,
      lt: startOfDay(),
    };
  }
  if (req.query.from || req.query.to) {
    q.joiningDate = {};
    if (req.query.from) q.joiningDate.gte = new Date(req.query.from);
    if (req.query.to) q.joiningDate.lte = new Date(req.query.to);
  }
  const and = [];
  if (req.query.search) {
    const term = String(req.query.search).trim();
    const emailTerm = term.toLowerCase();
    const phoneDigits = toLocalMobile(term);
    const or = [
      { name: { contains: term, mode: 'insensitive' } },
      { email: { contains: emailTerm, mode: 'insensitive' } },
      { memberCode: { contains: term, mode: 'insensitive' } },
      { phone: { contains: term, mode: 'insensitive' } },
    ];

    // Match mobiles even when stored with +91 / spaces / dashes.
    if (phoneDigits.length >= 5) {
      or.push({ phone: { contains: phoneDigits } });
      if (phoneDigits.length >= 10) {
        or.push({ phone: { contains: phoneDigits.slice(-10) } });
      }
    }

    // Multi-word names: require every word (e.g. "rahul sharma").
    const nameWords = term.split(/\s+/).filter((w) => w.length >= 2);
    if (nameWords.length > 1) {
      or.push({
        AND: nameWords.map((word) => ({
          name: { contains: word, mode: 'insensitive' },
        })),
      });
    }

    and.push({ OR: or });
  }
  if (req.query.healthIssue) {
    if (req.query.healthIssue === 'has') {
      and.push({ healthIssue: { not: '' } });
    } else if (req.query.healthIssue === 'none') {
      and.push({ OR: [{ healthIssue: '' }, { healthIssue: null }] });
    } else {
      and.push({
        healthIssue: { contains: String(req.query.healthIssue).trim(), mode: 'insensitive' },
      });
    }
  }
  if (and.length) q.AND = [...(q.AND || []), ...and];
  return q;
};

const resolveAdmissionBranch = async (req) => {
  if (req.user.role === 'TRAINER') {
    return req.user.branchId;
  }
  const branchId = req.body.branchId || req.branchId;
  if (!branchId) {
    const error = new Error('Select a branch for this admission');
    error.status = 400;
    throw error;
  }
  const branch = await req.prisma.branch.findFirst({
    where: { id: branchId, gymId: req.user.gymId },
  });
  if (!branch) {
    const error = new Error('Branch does not belong to this gym');
    error.status = 400;
    throw error;
  }
  return branch.id;
};

const assertSameBranchTrainer = async (req, trainerId, branchId) => {
  if (!trainerId) return null;
  const trainer = await req.prisma.trainer.findFirst({
    where: { id: trainerId, gymId: req.user.gymId },
  });
  if (!trainer || String(trainer.branchId) !== String(branchId)) {
    const error = new Error('Assigned trainer must belong to the same branch');
    error.status = 400;
    throw error;
  }
  return trainer;
};

const createAdmission = async (req) => {
  const gymId = req.user.gymId;
  const branchId = await resolveAdmissionBranch(req);
  const createdByTrainerId =
    req.user.role === 'TRAINER' ? req.user.trainerId : req.body.createdByTrainerId || null;

  if (createdByTrainerId) {
    await assertSameBranchTrainer(req, createdByTrainerId, branchId);
  }

  const assignedTrainerId = req.body.assignedTrainerId || createdByTrainerId || null;
  if (assignedTrainerId) {
    await assertSameBranchTrainer(req, assignedTrainerId, branchId);
  }

  if (
    !req.body.name ||
    !req.body.phone ||
    !req.body.membershipPlanId ||
    !req.body.startDate ||
    !req.body.healthIssue
  ) {
    const error = new Error('Name, phone, membership plan, start date and health issue are required');
    error.status = 400;
    throw error;
  }

  await assertUniqueContact(req, { phone: req.body.phone, email: req.body.email });

  const plan = await req.prisma.membershipPlan.findFirst({
    where: { id: req.body.membershipPlanId, gymId },
  });
  if (!plan || plan.status !== 'active') {
    const error = new Error('Membership plan not found');
    error.status = 400;
    throw error;
  }

  const startDate = new Date(req.body.startDate);
  const expiryDate = req.body.expiryDate ? new Date(req.body.expiryDate) : calculateExpiry(startDate, plan);
  const memberCode = await nextMemberCode(req.prisma, gymId);
  const status = computeMembershipStatus(expiryDate);

  const member = await req.prisma.member.create({
    data: {
      gymId,
      memberCode,
      branchId,
      name: req.body.name,
      phone: req.body.phone,
      email: req.body.email ? String(req.body.email).toLowerCase() : null,
      dateOfBirth: req.body.dateOfBirth ? new Date(req.body.dateOfBirth) : null,
      gender: req.body.gender || '',
      address: req.body.address || null,
      emergencyContact: req.body.emergencyContact || null,
      profilePhoto: req.file ? toPublicPath('members', req.file.filename) : req.body.profilePhoto || null,
      createdByTrainerId,
      assignedTrainerId,
      joiningDate: startDate,
      expiryDate,
      status,
      height: req.body.height || null,
      weight: req.body.weight || null,
      fitnessGoal: req.body.fitnessGoal || null,
      healthIssue: req.body.healthIssue,
      remarks: req.body.remarks || null,
    },
  });

  const membership = await req.prisma.membership.create({
    data: {
      gymId,
      memberId: member.id,
      branchId,
      membershipPlanId: plan.id,
      startDate,
      expiryDate,
      status: status === 'expired' ? 'expired' : 'active',
      createdByTrainerId,
    },
  });

  const updatedMember = await req.prisma.member.update({
    where: { id: member.id },
    data: { membershipId: membership.id },
  });

  await createMembershipPayment(req, { member: updatedMember, membership, plan });

  await req.prisma.auditLog.create({
    data: {
      gymId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      branchId,
      action: 'ADMISSION_CREATE',
      entity: 'Member',
      entityId: member.id,
    },
  });

  const full = await req.prisma.member.findFirst({
    where: { id: member.id, gymId },
    include: memberInclude,
  });
  return toApi(full);
};

exports.lookupMember = asyncHandler(async (req, res) => {
  const phone = String(req.query.phone || '').trim();
  const email = String(req.query.email || '').trim();

  if (!phone && !email) {
    return res.status(400).json({ message: 'Provide phone or email to look up' });
  }

  const [byPhone, byEmail] = await Promise.all([
    phone ? findMemberByPhone(req.prisma, req.user.gymId, phone) : null,
    email ? findMemberByEmail(req.prisma, req.user.gymId, email) : null,
  ]);

  const enrich = (item) =>
    item
      ? {
          ...toApi(item),
          membershipStatus:
            item.status === 'inactive' ? 'inactive' : computeMembershipStatus(item.expiryDate),
        }
      : null;

  res.json({
    byPhone: enrich(byPhone),
    byEmail: enrich(byEmail),
  });
});

exports.listMembers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req);
  const where = buildMemberQuery(req);
  const [items, total] = await Promise.all([
    req.prisma.member.findMany({
      where,
      include: memberInclude,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    req.prisma.member.count({ where }),
  ]);

  const enriched = items.map((item) => ({
    ...toApi(item),
    membershipStatus:
      item.status === 'inactive' ? 'inactive' : computeMembershipStatus(item.expiryDate),
    daysExpired: daysExpired(item.expiryDate),
    daysUntilExpiry: daysUntilExpiry(item.expiryDate),
  }));

  res.json(paginated({ items: enriched, total, page, limit }));
});

exports.getMember = asyncHandler(async (req, res) => {
  const member = await req.prisma.member.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId, ...req.branchFilter },
    include: memberInclude,
  });
  if (!member) return res.status(404).json({ message: 'Member not found' });
  res.json({ item: toApi(member) });
});

exports.createMember = asyncHandler(async (req, res) => {
  const item = await createAdmission(req);
  res.status(201).json({ item });
});

exports.updateMember = asyncHandler(async (req, res) => {
  const where =
    req.user.role === 'OWNER'
      ? { id: req.params.id, gymId: req.user.gymId }
      : { id: req.params.id, gymId: req.user.gymId, ...req.branchFilter };

  const member = await req.prisma.member.findFirst({ where });
  if (!member) return res.status(404).json({ message: 'Member not found' });

  if (req.user.role === 'TRAINER') {
    delete req.body.branchId;
    delete req.body.createdByTrainerId;
  }

  const data = {};

  if (req.body.assignedTrainerId !== undefined) {
    if (req.body.assignedTrainerId) {
      await assertSameBranchTrainer(req, req.body.assignedTrainerId, member.branchId);
      data.assignedTrainerId = req.body.assignedTrainerId;
    } else {
      data.assignedTrainerId = null;
    }
  }

  const nextPhone = req.body.phone !== undefined ? req.body.phone : member.phone;
  const nextEmail = req.body.email !== undefined ? req.body.email : member.email;
  await assertUniqueContact(req, {
    phone: nextPhone,
    email: nextEmail,
    excludeId: member.id,
  });

  const allowed = [
    'name',
    'phone',
    'email',
    'dateOfBirth',
    'gender',
    'address',
    'emergencyContact',
    'height',
    'weight',
    'fitnessGoal',
    'healthIssue',
    'remarks',
    'status',
  ];
  allowed.forEach((field) => {
    if (req.body[field] !== undefined) {
      if (field === 'dateOfBirth') {
        data[field] = req.body[field] ? new Date(req.body[field]) : null;
      } else if (field === 'email') {
        data[field] = req.body[field] ? String(req.body[field]).toLowerCase() : null;
      } else {
        data[field] = req.body[field];
      }
    }
  });
  if (req.body.status === 'active') {
    data.status = computeMembershipStatus(member.expiryDate);
  }
  if (req.file) data.profilePhoto = toPublicPath('members', req.file.filename);

  await req.prisma.member.update({ where: { id: member.id }, data });
  const item = await req.prisma.member.findFirst({
    where: { id: member.id },
    include: memberInclude,
  });
  res.json({ item: toApi(item) });
});

exports.assignTrainer = asyncHandler(async (req, res) => {
  const member = await req.prisma.member.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId, ...req.branchFilter },
  });
  if (!member) return res.status(404).json({ message: 'Member not found' });
  await assertSameBranchTrainer(req, req.body.assignedTrainerId, member.branchId);
  await req.prisma.member.update({
    where: { id: member.id },
    data: { assignedTrainerId: req.body.assignedTrainerId || null },
  });
  const item = await req.prisma.member.findFirst({
    where: { id: member.id },
    include: memberInclude,
  });
  res.json({ item: toApi(item) });
});

exports.sendReminder = asyncHandler(async (req, res) => {
  const member = await req.prisma.member.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId, ...req.branchFilter },
  });
  if (!member) return res.status(404).json({ message: 'Member not found' });

  if (req.user.role === 'TRAINER') {
    const trainerId = String(req.user.trainerId || '');
    const allowed =
      String(member.assignedTrainerId || '') === trainerId ||
      String(member.createdByTrainerId || '') === trainerId;
    if (!allowed) {
      return res.status(403).json({ message: 'You can only remind members assigned to you or added by you' });
    }
  }

  const days = daysUntilExpiry(member.expiryDate);
  if (days == null || days > 7) {
    return res.status(400).json({
      message: 'Reminders can only be sent for members who are expired or expiring within 7 days',
    });
  }

  const result = await sendMembershipReminder({
    member,
    gymName: req.gym?.name || 'the gym',
    force: true,
    source: 'manual',
    triggeredByUserId: req.user.userId,
    prisma: req.prisma,
  });

  await req.prisma.auditLog.create({
    data: {
      gymId: req.user.gymId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      branchId: member.branchId,
      action: 'MEMBER_REMINDER_SEND',
      entity: 'Member',
      entityId: member.id,
    },
  });

  const parts = [...(result.details || [])];
  if (result.problems?.length) parts.push(`Also: ${result.problems.join(' · ')}`);
  if (result.hints?.length) parts.push(result.hints.join('. '));

  res.json({
    item: toApi(member),
    result,
    message: parts.join('. ') || 'Reminder processed',
  });
});

exports.createAdmission = createAdmission;

module.exports.buildMemberQuery = buildMemberQuery;
module.exports.memberInclude = memberInclude;
