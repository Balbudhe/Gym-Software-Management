const asyncHandler = require('../utils/asyncHandler');
const { expiryFilter } = require('../services/membershipService');
const { startOfDay, addDays, workingHoursDecimal } = require('../utils/dates');
const { attendanceDateKey, closeStaleShifts } = require('../services/attendanceService');
const { isSunday } = require('../utils/trainerBatches');
const { toApi } = require('../utils/serialize');

exports.memberReport = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  const branches = req.branchId
    ? await req.prisma.branch.findMany({ where: { id: req.branchId, gymId } })
    : await req.prisma.branch.findMany({ where: { gymId } });

  const items = await Promise.all(
    branches.map(async (branch) => {
      const branchId = branch.id;
      const [total, active, expiring, expired] = await Promise.all([
        req.prisma.member.count({ where: { gymId, branchId, status: { not: 'inactive' } } }),
        req.prisma.member.count({ where: { gymId, branchId, ...expiryFilter('active') } }),
        req.prisma.member.count({
          where: {
            gymId,
            branchId,
            ...expiryFilter('expiring', req.query.expiringDays || 7),
          },
        }),
        req.prisma.member.count({ where: { gymId, branchId, ...expiryFilter('expired') } }),
      ]);
      return {
        branchId,
        branch: branch.name,
        totalMembers: total,
        active,
        expiring,
        expired,
      };
    })
  );

  res.json({ items });
});

exports.admissionReport = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  const where = { gymId, ...req.branchFilter };
  if (req.query.from || req.query.to) {
    where.createdAt = {};
    if (req.query.from) where.createdAt.gte = new Date(req.query.from);
    if (req.query.to) where.createdAt.lte = new Date(req.query.to);
  }

  const rows = await req.prisma.member.groupBy({
    by: ['branchId', 'createdByTrainerId'],
    where,
    _count: { _all: true },
  });

  const items = await Promise.all(
    rows.map(async (row) => {
      const branch = await req.prisma.branch.findFirst({
        where: { id: row.branchId, gymId },
        select: { name: true },
      });
      const trainer = row.createdByTrainerId
        ? await req.prisma.trainer.findFirst({
            where: { id: row.createdByTrainerId, gymId },
            select: { name: true },
          })
        : null;
      return {
        branchId: row.branchId,
        branch: branch?.name || 'Unknown',
        trainerId: row.createdByTrainerId,
        trainer: trainer?.name || 'Owner',
        admissions: row._count._all,
      };
    })
  );

  items.sort((a, b) => b.admissions - a.admissions);
  res.json({ items });
});

exports.trainerReport = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  const trainers = await req.prisma.trainer.findMany({
    where: { gymId, ...req.branchFilter },
    include: { branch: { select: { id: true, name: true } } },
  });

  const items = await Promise.all(
    trainers.map(async (trainer) => {
      const [admissions, assigned, active] = await Promise.all([
        req.prisma.member.count({ where: { gymId, createdByTrainerId: trainer.id } }),
        req.prisma.member.count({ where: { gymId, assignedTrainerId: trainer.id } }),
        req.prisma.member.count({
          where: { gymId, assignedTrainerId: trainer.id, ...expiryFilter('active') },
        }),
      ]);
      const api = toApi(trainer);
      return {
        trainerId: trainer.id,
        trainer: trainer.name,
        branch: api.branchId?.name,
        branchId: api.branchId?._id || trainer.branchId,
        admissions,
        assigned,
        active,
      };
    })
  );

  res.json({ items });
});

exports.attendanceReport = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  const from = req.query.from ? startOfDay(new Date(req.query.from)) : startOfDay(addDays(new Date(), -30));
  const to = req.query.to ? startOfDay(new Date(req.query.to)) : attendanceDateKey();
  const dayCount = Math.max(1, Math.round((to - from) / 86400000) + 1);
  let holidays = 0;
  for (let offset = 0; offset < dayCount; offset += 1) {
    if (isSunday(addDays(from, offset))) holidays += 1;
  }
  const workingDays = Math.max(1, dayCount - holidays);
  await closeStaleShifts(req.prisma, { gymId, ...req.branchFilter });

  const trainers = await req.prisma.trainer.findMany({
    where: { gymId, ...req.branchFilter, status: 'active' },
    include: { branch: { select: { id: true, name: true } } },
  });

  const items = await Promise.all(
    trainers.map(async (trainer) => {
      const records = await req.prisma.trainerAttendance.findMany({
        where: {
          gymId,
          trainerId: trainer.id,
          date: { gte: from, lte: to },
        },
      });

      let present = 0;
      let late = 0;
      let hours = 0;
      records.forEach((r) => {
        if (r.status === 'late' || (r.lateCheckIn && r.status === 'present')) late += 1;
        if (r.status === 'present' || r.status === 'late') present += 1;
        hours += workingHoursDecimal(r.checkInTime, r.checkOutTime);
      });
      const absent = Math.max(0, workingDays - present);
      const percent = Math.round((present / workingDays) * 100);
      const api = toApi(trainer);

      return {
        trainerId: trainer.id,
        trainer: trainer.name,
        branch: api.branchId?.name,
        branchId: api.branchId?._id || trainer.branchId,
        present,
        late,
        absent,
        holidays,
        attendancePercent: percent,
        workingHours: Number(hours.toFixed(1)),
      };
    })
  );

  res.json({ items, range: { from, to, dayCount } });
});
