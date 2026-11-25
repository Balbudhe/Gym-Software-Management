const bcrypt = require('bcryptjs');
const asyncHandler = require('../utils/asyncHandler');
const { parsePagination, paginated } = require('../utils/pagination');
const { startOfDay, addDays, workingHours } = require('../utils/dates');
const { expiryFilter } = require('../services/membershipService');
const { toPublicPath } = require('../config/cloudStorage');
const { normalizeBatches, isSunday, formatMinutes } = require('../utils/trainerBatches');
const {
  attendanceDateKey,
  closeStaleShifts,
  statusForCompletedShift,
} = require('../services/attendanceService');
const { toApi, toApiList } = require('../utils/serialize');

const trainerQuery = (req) => {
  const q = { gymId: req.user.gymId, ...req.branchFilter };
  if (req.query.status) q.status = req.query.status;
  if (req.query.search) {
    const term = String(req.query.search).trim();
    q.OR = [
      { name: { contains: term, mode: 'insensitive' } },
      { email: { contains: term, mode: 'insensitive' } },
      { phone: { contains: term, mode: 'insensitive' } },
      { specialization: { contains: term, mode: 'insensitive' } },
    ];
  }
  return q;
};

exports.listTrainers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req);
  const where = trainerQuery(req);
  const [items, total] = await Promise.all([
    req.prisma.trainer.findMany({
      where,
      include: { branch: { select: { id: true, name: true, branchCode: true, city: true } } },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    req.prisma.trainer.count({ where }),
  ]);
  res.json(paginated({ items: toApiList(items), total, page, limit }));
});

exports.getTrainer = asyncHandler(async (req, res) => {
  const trainer = await req.prisma.trainer.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId, ...req.branchFilter },
    include: { branch: { select: { id: true, name: true, branchCode: true, city: true } } },
  });
  if (!trainer) return res.status(404).json({ message: 'Trainer not found' });
  res.json({ item: toApi(trainer) });
});

exports.createTrainer = asyncHandler(async (req, res) => {
  const { name, email, phone, password, branchId, specialization, experience, joiningDate } = req.body;
  if (!name || !email || !password || !branchId) {
    return res.status(400).json({ message: 'Name, email, password and branch are required' });
  }

  const batches = normalizeBatches(req.body.batches);
  if (!batches.length) {
    return res.status(400).json({ message: 'Select at least one trainer batch with timing' });
  }

  const gymId = req.user.gymId;
  const branch = await req.prisma.branch.findFirst({ where: { id: branchId, gymId } });
  if (!branch) return res.status(400).json({ message: 'Branch does not belong to this gym' });

  const normalizedEmail = String(email).toLowerCase();
  const existingUser = await req.prisma.user.findFirst({
    where: { gymId, email: normalizedEmail },
  });
  if (existingUser) return res.status(409).json({ message: 'A user with this email already exists' });

  const hashed = await bcrypt.hash(password, 10);

  const trainer = await req.prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        gymId,
        name,
        email: normalizedEmail,
        password: hashed,
        role: 'TRAINER',
        branchId: branch.id,
        isActive: true,
      },
    });

    const created = await tx.trainer.create({
      data: {
        gymId,
        userId: user.id,
        branchId: branch.id,
        name,
        email: normalizedEmail,
        phone: phone || null,
        specialization: specialization || null,
        experience: experience || null,
        joiningDate: joiningDate ? new Date(joiningDate) : new Date(),
        status: 'active',
        batches,
        profilePhoto: req.file ? toPublicPath('trainers', req.file.filename) : null,
      },
    });

    await tx.user.update({
      where: { id: user.id },
      data: { trainerId: created.id },
    });

    return created;
  });

  await req.prisma.auditLog.create({
    data: {
      gymId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      branchId: branch.id,
      action: 'TRAINER_CREATE',
      entity: 'Trainer',
      entityId: trainer.id,
    },
  });

  res.status(201).json({ item: toApi(trainer) });
});

exports.updateTrainer = asyncHandler(async (req, res) => {
  const trainer = await req.prisma.trainer.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId },
  });
  if (!trainer) return res.status(404).json({ message: 'Trainer not found' });

  const data = {};
  if (req.body.branchId && String(req.body.branchId) !== String(trainer.branchId)) {
    const branch = await req.prisma.branch.findFirst({
      where: { id: req.body.branchId, gymId: req.user.gymId },
    });
    if (!branch) return res.status(400).json({ message: 'Branch does not belong to this gym' });
    data.branchId = branch.id;
    await req.prisma.user.update({
      where: { id: trainer.userId },
      data: { branchId: branch.id },
    });
  }

  ['name', 'phone', 'specialization', 'experience', 'joiningDate', 'status'].forEach((field) => {
    if (req.body[field] !== undefined) {
      data[field] = field === 'joiningDate' ? new Date(req.body[field]) : req.body[field];
    }
  });
  if (req.body.batches !== undefined) {
    const batches = normalizeBatches(req.body.batches);
    if (!batches.length) {
      return res.status(400).json({ message: 'Select at least one trainer batch with timing' });
    }
    data.batches = batches;
  }
  if (req.file) data.profilePhoto = toPublicPath('trainers', req.file.filename);

  const updated = await req.prisma.trainer.update({
    where: { id: trainer.id },
    data,
  });

  if (req.body.name || req.body.status === 'inactive' || req.body.status === 'active') {
    const userData = {};
    if (req.body.name) userData.name = req.body.name;
    if (req.body.status === 'inactive') userData.isActive = false;
    if (req.body.status === 'active') userData.isActive = true;
    if (Object.keys(userData).length) {
      await req.prisma.user.update({ where: { id: trainer.userId }, data: userData });
    }
  }

  res.json({ item: toApi(updated) });
});

exports.removeTrainer = asyncHandler(async (req, res) => {
  const trainer = await req.prisma.trainer.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId, ...req.branchFilter },
  });
  if (!trainer) return res.status(404).json({ message: 'Trainer not found' });
  if (trainer.status === 'inactive') {
    return res.status(400).json({ message: 'Trainer is already removed' });
  }

  const today = attendanceDateKey();
  const openShift = await req.prisma.trainerAttendance.findFirst({
    where: {
      gymId: req.user.gymId,
      trainerId: trainer.id,
      date: today,
      checkInTime: { not: null },
      checkOutTime: null,
    },
  });
  if (openShift) {
    const checkOutTime = new Date();
    const result = statusForCompletedShift(
      { ...openShift, checkOutTime },
      trainer.batches || []
    );
    await req.prisma.trainerAttendance.update({
      where: { id: openShift.id },
      data: {
        checkOutTime,
        workedMinutes: result.workedMinutes,
        requiredMinutes: result.requiredMinutes,
        status: result.status,
        absentReason: result.absentReason,
      },
    });
  }

  const updated = await req.prisma.trainer.update({
    where: { id: trainer.id },
    data: { status: 'inactive' },
  });
  await req.prisma.user.update({
    where: { id: trainer.userId },
    data: { isActive: false },
  });
  await req.prisma.member.updateMany({
    where: { gymId: req.user.gymId, assignedTrainerId: trainer.id },
    data: { assignedTrainerId: null },
  });

  await req.prisma.auditLog.create({
    data: {
      gymId: req.user.gymId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      branchId: trainer.branchId,
      action: 'TRAINER_REMOVE',
      entity: 'Trainer',
      entityId: trainer.id,
    },
  });

  res.json({ item: toApi(updated), message: 'Trainer removed' });
});

exports.trainerStats = asyncHandler(async (req, res) => {
  const trainer = await req.prisma.trainer.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId, ...req.branchFilter },
    include: { branch: { select: { id: true, name: true, branchCode: true } } },
  });
  if (!trainer) return res.status(404).json({ message: 'Trainer not found' });

  const trainerId = trainer.id;
  const gymId = req.user.gymId;
  await closeStaleShifts(req.prisma, { gymId, trainerId });
  const today = startOfDay();
  const monthAgo = addDays(today, -29);

  const [admissions, assigned, active, expiring, expired, attendanceDocs] = await Promise.all([
    req.prisma.member.count({ where: { gymId, createdByTrainerId: trainerId } }),
    req.prisma.member.count({
      where: { gymId, assignedTrainerId: trainerId, status: { not: 'inactive' } },
    }),
    req.prisma.member.count({
      where: { gymId, assignedTrainerId: trainerId, ...expiryFilter('active') },
    }),
    req.prisma.member.count({
      where: { gymId, assignedTrainerId: trainerId, ...expiryFilter('expiring', 7) },
    }),
    req.prisma.member.count({
      where: { gymId, assignedTrainerId: trainerId, ...expiryFilter('expired') },
    }),
    req.prisma.trainerAttendance.findMany({
      where: { gymId, trainerId, date: { gte: monthAgo, lte: today } },
    }),
  ]);

  const present = attendanceDocs.filter((a) => a.status === 'present' || a.status === 'late').length;
  let workingDays = 0;
  for (let offset = 0; offset < 30; offset += 1) {
    if (!isSunday(addDays(today, -offset))) workingDays += 1;
  }
  const attendancePercent = workingDays ? Math.round((present / workingDays) * 100) : 0;

  const admissionHistory = await req.prisma.member.findMany({
    where: { gymId, createdByTrainerId: trainerId },
    orderBy: { createdAt: 'desc' },
    take: 20,
    include: {
      branch: { select: { id: true, name: true } },
      assignedTrainer: { select: { id: true, name: true } },
      membership: true,
    },
  });

  const attendanceHistory = (
    await req.prisma.trainerAttendance.findMany({
      where: { gymId, trainerId },
      orderBy: { date: 'desc' },
      take: 30,
      include: { branch: { select: { id: true, name: true } } },
    })
  ).map((row) => {
    const item = toApi(row);
    return {
      ...item,
      workingHours: workingHours(row.checkInTime, row.checkOutTime),
      requiredLabel: row.requiredMinutes != null ? formatMinutes(row.requiredMinutes) : null,
      workedLabel: row.workedMinutes != null ? formatMinutes(row.workedMinutes) : null,
    };
  });

  res.json({
    item: toApi(trainer),
    stats: {
      admissions,
      assignedMembers: assigned,
      activeMembers: active,
      expiringMembers: expiring,
      expiredMembers: expired,
      attendancePercent,
    },
    admissionHistory: toApiList(admissionHistory),
    attendanceHistory,
  });
});

exports.performance = asyncHandler(async (req, res) => {
  const trainers = await req.prisma.trainer.findMany({
    where: { gymId: req.user.gymId, ...req.branchFilter, status: 'active' },
    include: { branch: { select: { id: true, name: true } } },
  });

  const items = await Promise.all(
    trainers.map(async (trainer) => {
      const trainerId = trainer.id;
      const gymId = req.user.gymId;
      const [admissions, assigned, active] = await Promise.all([
        req.prisma.member.count({ where: { gymId, createdByTrainerId: trainerId } }),
        req.prisma.member.count({ where: { gymId, assignedTrainerId: trainerId } }),
        req.prisma.member.count({
          where: { gymId, assignedTrainerId: trainerId, ...expiryFilter('active') },
        }),
      ]);
      return { ...toApi(trainer), stats: { admissions, assigned, active } };
    })
  );

  res.json({ items });
});
