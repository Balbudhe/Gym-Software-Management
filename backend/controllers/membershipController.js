const asyncHandler = require('../utils/asyncHandler');
const { parsePagination, paginated } = require('../utils/pagination');
const { calculateExpiry, computeMembershipStatus } = require('../services/membershipService');
const { createMembershipPayment } = require('../services/paymentService');
const { toApi, toApiList } = require('../utils/serialize');

exports.listPlans = asyncHandler(async (req, res) => {
  const items = await req.prisma.membershipPlan.findMany({
    where: { gymId: req.user.gymId },
    orderBy: { price: 'asc' },
  });
  res.json({ items: toApiList(items) });
});

exports.createPlan = asyncHandler(async (req, res) => {
  const { name, durationValue, durationUnit, price, description } = req.body;
  if (!name || !durationValue || price === undefined) {
    return res.status(400).json({ message: 'Name, duration and price are required' });
  }
  const item = await req.prisma.membershipPlan.create({
    data: {
      gymId: req.user.gymId,
      name,
      durationValue: Number(durationValue),
      durationUnit: durationUnit || 'month',
      price: Number(price),
      description: description || null,
      status: 'active',
    },
  });
  res.status(201).json({ item: toApi(item) });
});

exports.updatePlan = asyncHandler(async (req, res) => {
  const existing = await req.prisma.membershipPlan.findFirst({
    where: { id: req.params.id, gymId: req.user.gymId },
  });
  if (!existing) return res.status(404).json({ message: 'Plan not found' });

  const data = {};
  ['name', 'durationValue', 'durationUnit', 'price', 'description', 'status'].forEach((field) => {
    if (req.body[field] !== undefined) {
      data[field] =
        field === 'durationValue' || field === 'price' ? Number(req.body[field]) : req.body[field];
    }
  });

  const item = await req.prisma.membershipPlan.update({
    where: { id: existing.id },
    data,
  });
  res.json({ item: toApi(item) });
});

exports.listMemberships = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req);
  const where = { gymId: req.user.gymId, ...req.branchFilter };
  if (req.query.memberId) where.memberId = req.query.memberId;
  if (req.query.status) where.status = req.query.status;

  const [items, total] = await Promise.all([
    req.prisma.membership.findMany({
      where,
      include: {
        member: { select: { id: true, name: true, memberCode: true, phone: true } },
        branch: { select: { id: true, name: true } },
        membershipPlan: {
          select: { id: true, name: true, price: true, durationValue: true, durationUnit: true },
        },
        createdByTrainer: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    req.prisma.membership.count({ where }),
  ]);
  res.json(paginated({ items: toApiList(items), total, page, limit }));
});

exports.createMembership = asyncHandler(async (req, res) => {
  const gymId = req.user.gymId;
  const member = await req.prisma.member.findFirst({
    where: { id: req.body.memberId, gymId, ...req.branchFilter },
  });
  if (!member) return res.status(404).json({ message: 'Member not found' });

  const plan = await req.prisma.membershipPlan.findFirst({
    where: { id: req.body.membershipPlanId, gymId },
  });
  if (!plan) return res.status(400).json({ message: 'Plan not found' });

  const startDate = new Date(req.body.startDate || Date.now());
  const expiryDate = req.body.expiryDate ? new Date(req.body.expiryDate) : calculateExpiry(startDate, plan);
  const status = computeMembershipStatus(expiryDate) === 'expired' ? 'expired' : 'active';
  const createdByTrainerId =
    req.user.role === 'TRAINER' ? req.user.trainerId : req.body.createdByTrainerId || null;

  const item = await req.prisma.membership.create({
    data: {
      gymId,
      memberId: member.id,
      branchId: member.branchId,
      membershipPlanId: plan.id,
      startDate,
      expiryDate,
      status,
      createdByTrainerId,
    },
  });

  const updatedMember = await req.prisma.member.update({
    where: { id: member.id },
    data: {
      membershipId: item.id,
      joiningDate: startDate,
      expiryDate,
      status: status === 'expired' ? 'expired' : 'active',
    },
  });

  await createMembershipPayment(req, { member: updatedMember, membership: item, plan });

  res.status(201).json({ item: toApi(item) });
});
