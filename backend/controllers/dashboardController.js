const asyncHandler = require('../utils/asyncHandler');
const { expiryFilter } = require('../services/membershipService');
const { addDays, IST, ymdIst, startOfIstDay } = require('../utils/dates');
const { attendanceDateKey, PRESENT_STATUSES } = require('../services/attendanceService');
const { toApi, toApiList } = require('../utils/serialize');
const { Prisma } = require('@prisma/client');

const ADMISSION_DAYS = 14;

const fillAdmissionDays = (rows, from, days = ADMISSION_DAYS) => {
  const counts = new Map((rows || []).map((row) => [row._id || row.date, Number(row.count) || 0]));
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(from.getTime() + index * 86400000);
    const key = ymdIst(day);
    return { _id: key, count: counts.get(key) || 0 };
  });
};

exports.overview = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  const memberMatch = { gymId, ...req.branchFilter, status: { not: 'inactive' } };
  const trainerMatch = { gymId, ...req.branchFilter, status: 'active' };
  const today = attendanceDateKey();
  const from = startOfIstDay(addDays(new Date(), -(ADMISSION_DAYS - 1)));

  const [
    totalMembers,
    totalTrainers,
    activeMembers,
    expiringSoon,
    expired,
    presentToday,
    recentAdmissions,
    recentAttendance,
  ] = await Promise.all([
    req.prisma.member.count({ where: memberMatch }),
    req.prisma.trainer.count({ where: trainerMatch }),
    req.prisma.member.count({ where: { gymId, ...req.branchFilter, ...expiryFilter('active') } }),
    req.prisma.member.count({
      where: { gymId, ...req.branchFilter, ...expiryFilter('expiring', 7) },
    }),
    req.prisma.member.count({ where: { gymId, ...req.branchFilter, ...expiryFilter('expired') } }),
    req.prisma.trainerAttendance.count({
      where: {
        gymId,
        ...req.branchFilter,
        date: today,
        status: { in: PRESENT_STATUSES },
      },
    }),
    req.prisma.member.findMany({
      where: { gymId, ...req.branchFilter },
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: {
        branch: { select: { id: true, name: true } },
        createdByTrainer: { select: { id: true, name: true } },
        assignedTrainer: { select: { id: true, name: true } },
      },
    }),
    req.prisma.trainerAttendance.findMany({
      where: { gymId, ...req.branchFilter, date: today },
      include: {
        branch: { select: { id: true, name: true } },
        trainer: { select: { id: true, name: true } },
      },
    }),
  ]);

  const admissionsByDayRaw = await req.prisma.$queryRaw`
    SELECT to_char(timezone(${IST}, "createdAt"), 'YYYY-MM-DD') AS date,
           COUNT(*)::int AS count
    FROM members
    WHERE "gymId" = ${gymId}
      AND "createdAt" >= ${from}
      ${req.branchFilter.branchId ? Prisma.sql`AND "branchId" = ${req.branchFilter.branchId}` : Prisma.empty}
    GROUP BY 1
    ORDER BY 1
  `;
  const admissionsByDay = fillAdmissionDays(
    admissionsByDayRaw.map((r) => ({ _id: r.date, count: r.count })),
    from
  );

  let myStats = null;
  if (req.user.role === 'TRAINER') {
    const trainerId = req.user.trainerId;
    const [myAdmissions, myMembers, myExpiring, myExpired, todayAttendance] = await Promise.all([
      req.prisma.member.count({ where: { gymId, createdByTrainerId: trainerId } }),
      req.prisma.member.count({
        where: { gymId, assignedTrainerId: trainerId, status: { not: 'inactive' } },
      }),
      req.prisma.member.count({
        where: { gymId, assignedTrainerId: trainerId, ...expiryFilter('expiring', 7) },
      }),
      req.prisma.member.count({
        where: { gymId, assignedTrainerId: trainerId, ...expiryFilter('expired') },
      }),
      req.prisma.trainerAttendance.findFirst({
        where: { gymId, trainerId, date: today },
      }),
    ]);
    myStats = {
      myAdmissions,
      myMembers,
      myExpiring,
      myExpired,
      todayAttendance: todayAttendance ? toApi(todayAttendance) : null,
    };
  }

  res.json({
    stats: {
      totalMembers,
      totalTrainers,
      activeMembers,
      expiringSoon,
      expired,
      presentToday,
    },
    recentAdmissions: toApiList(recentAdmissions),
    recentAttendance: toApiList(recentAttendance),
    admissionsByDay,
    myStats,
  });
});
