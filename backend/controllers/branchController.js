const asyncHandler = require('../utils/asyncHandler');
const { nextBranchCode } = require('../utils/codes');
const { startOfDay } = require('../utils/dates');
const { expiryFilter } = require('../services/membershipService');
const { attendanceDateKey, PRESENT_STATUSES } = require('../services/attendanceService');
const { toApi, toApiList } = require('../utils/serialize');

const withCounts = async (prisma, gymId, branches) => {
  const today = attendanceDateKey();
  const expiring = expiryFilter('expiring', 7);

  return Promise.all(
    branches.map(async (branch) => {
      const branchId = branch.id;
      const [trainers, members, activeMembers, expiringMembers, expiredMembers, presentToday] =
        await Promise.all([
          prisma.trainer.count({ where: { gymId, branchId, status: 'active' } }),
          prisma.member.count({ where: { gymId, branchId, status: { not: 'inactive' } } }),
          prisma.member.count({ where: { gymId, branchId, ...expiryFilter('active') } }),
          prisma.member.count({ where: { gymId, branchId, ...expiring } }),
          prisma.member.count({ where: { gymId, branchId, ...expiryFilter('expired') } }),
          prisma.trainerAttendance.count({
            where: {
              gymId,
              branchId,
              date: today,
              status: { in: PRESENT_STATUSES },
            },
          }),
        ]);

      return {
        ...toApi(branch),
        counts: {
          trainers,
          members,
          activeMembers,
          expiringMembers,
          expiredMembers,
          presentToday,
        },
      };
    })
  );
};

exports.listBranches = asyncHandler(async (req, res) => {
  const branches = await req.prisma.branch.findMany({
    where: { gymId: req.user.gymId },
    orderBy: { createdAt: 'asc' },
  });
  const items = await withCounts(req.prisma, req.user.gymId, branches);
  res.json({ items });
});

exports.getBranch = asyncHandler(async (req, res) => {
  const branch = await req.prisma.branch.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId },
  });
  if (!branch) return res.status(404).json({ message: 'Branch not found' });
  const [item] = await withCounts(req.prisma, req.user.gymId, [branch]);
  res.json({ item });
});

exports.createBranch = asyncHandler(async (req, res) => {
  const { name, branchCode, address, city, state, pincode, phone, email } = req.body;
  if (!name) return res.status(400).json({ message: 'Branch name is required' });

  const code = (branchCode || (await nextBranchCode(req.prisma, req.user.gymId))).toUpperCase();
  const exists = await req.prisma.branch.findFirst({
    where: { gymId: req.user.gymId, branchCode: code },
  });
  if (exists) return res.status(409).json({ message: 'Branch code must be unique inside the gym' });

  const branch = await req.prisma.branch.create({
    data: {
      gymId: req.user.gymId,
      name,
      branchCode: code,
      address,
      city,
      state,
      pincode,
      phone,
      email: email ? String(email).toLowerCase() : null,
      status: 'active',
    },
  });

  await req.prisma.auditLog.create({
    data: {
      gymId: req.user.gymId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      branchId: branch.id,
      action: 'BRANCH_CREATE',
      entity: 'Branch',
      entityId: branch.id,
    },
  });

  res.status(201).json({ item: toApi(branch) });
});

exports.updateBranch = asyncHandler(async (req, res) => {
  const branch = await req.prisma.branch.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId },
  });
  if (!branch) return res.status(404).json({ message: 'Branch not found' });

  const data = {};
  const fields = ['name', 'address', 'city', 'state', 'pincode', 'phone', 'email', 'status'];
  fields.forEach((field) => {
    if (req.body[field] !== undefined) data[field] = req.body[field];
  });

  if (req.body.branchCode && req.body.branchCode.toUpperCase() !== branch.branchCode) {
    const code = req.body.branchCode.toUpperCase();
    const exists = await req.prisma.branch.findFirst({
      where: { gymId: req.user.gymId, branchCode: code, NOT: { id: branch.id } },
    });
    if (exists) return res.status(409).json({ message: 'Branch code must be unique inside the gym' });
    data.branchCode = code;
  }

  const updated = await req.prisma.branch.update({
    where: { id: branch.id },
    data,
  });
  res.json({ item: toApi(updated) });
});

exports.deactivateBranch = asyncHandler(async (req, res) => {
  const branch = await req.prisma.branch.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId },
  });
  if (!branch) return res.status(404).json({ message: 'Branch not found' });
  const updated = await req.prisma.branch.update({
    where: { id: branch.id },
    data: { status: branch.status === 'active' ? 'inactive' : 'active' },
  });
  res.json({ item: toApi(updated) });
});

exports.branchOverview = asyncHandler(async (req, res) => {
  const branch = await req.prisma.branch.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId },
  });
  if (!branch) return res.status(404).json({ message: 'Branch not found' });

  const branchId = branch.id;
  const gymId = req.user.gymId;
  const today = attendanceDateKey();
  const [item] = await withCounts(req.prisma, gymId, [branch]);

  const [recentAdmissions, attendance, membershipStatus] = await Promise.all([
    req.prisma.member.findMany({
      where: { gymId, branchId },
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: {
        createdByTrainer: { select: { id: true, name: true } },
        assignedTrainer: { select: { id: true, name: true } },
      },
    }),
    req.prisma.trainerAttendance.findMany({
      where: { gymId, branchId, date: today },
      include: { trainer: { select: { id: true, name: true } } },
    }),
    (async () => {
      const todayStart = startOfDay();
      const [active, expiring, expired] = await Promise.all([
        req.prisma.member.count({ where: { gymId, branchId, ...expiryFilter('active') } }),
        req.prisma.member.count({ where: { gymId, branchId, ...expiryFilter('expiring', 7) } }),
        req.prisma.member.count({ where: { gymId, branchId, ...expiryFilter('expired') } }),
      ]);
      return { active, expiring, expired, asOf: todayStart };
    })(),
  ]);

  res.json({
    item,
    recentAdmissions: toApiList(recentAdmissions),
    attendance: toApiList(attendance),
    membershipStatus,
  });
});
