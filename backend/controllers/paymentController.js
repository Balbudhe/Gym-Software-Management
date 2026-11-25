const asyncHandler = require('../utils/asyncHandler');
const { parsePagination, paginated } = require('../utils/pagination');
const {
  startOfDay,
  endOfDay,
  IST,
  ymdIst,
  startOfIstDay,
  endOfIstDay,
  parseYmdIst,
  monthKeyIst,
  monthRangeIst,
} = require('../utils/dates');
const { paymentsEnabled, parsePaymentMethod, parseAmount, withCollector } = require('../services/paymentService');
const { toApi, toApiList } = require('../utils/serialize');
const { Prisma } = require('@prisma/client');

const paymentInclude = {
  member: { select: { id: true, name: true, memberCode: true, phone: true } },
  membership: { select: { id: true, startDate: true, expiryDate: true, status: true } },
  branch: { select: { id: true, name: true, branchCode: true } },
  createdByTrainer: { select: { id: true, name: true } },
};

const emptyTotals = () => ({ cash: 0, online: 0, total: 0, count: 0 });

const totalsFromRows = (rows) => {
  const out = emptyTotals();
  (rows || []).forEach((row) => {
    const amount = Number(row.total) || 0;
    const count = Number(row.count) || 0;
    if (row.method === 'cash') out.cash = amount;
    if (row.method === 'online') out.online = amount;
    out.total += amount;
    out.count += count;
  });
  return out;
};

const methodTotals = async (prisma, where) => {
  const rows = await prisma.membershipPayment.groupBy({
    by: ['method'],
    where,
    _sum: { amount: true },
    _count: { _all: true },
  });
  return rows.map((row) => ({
    method: row.method,
    total: row._sum.amount || 0,
    count: row._count._all || 0,
  }));
};

exports.paymentHistory = asyncHandler(async (req, res) => {
  const method = parsePaymentMethod(req.query.method);
  const todayStart = startOfIstDay();
  const todayEnd = endOfIstDay();
  const todayKey = ymdIst();
  const gymId = req.user.gymId;

  const selectedDay = parseYmdIst(req.query.date);
  const hasDate = Boolean(selectedDay && selectedDay <= todayStart);
  const dayStart = hasDate ? selectedDay : todayStart;
  const dayKey = hasDate ? ymdIst(dayStart) : null;
  const dayEnd = endOfIstDay(dayStart);

  const month = monthRangeIst(req.query.month || (dayKey || todayKey).slice(0, 7) || monthKeyIst());
  const itemPaidAt = hasDate
    ? { gte: dayStart, lte: dayEnd }
    : { gte: month.start, lt: month.endExclusive };

  const baseMatch = { gymId, ...req.branchFilter };
  if (method) baseMatch.method = method;

  const [todayRows, dayRows, monthRows, dailyRows, items] = await Promise.all([
    methodTotals(req.prisma, { ...baseMatch, paidAt: { gte: todayStart, lte: todayEnd } }),
    methodTotals(req.prisma, { ...baseMatch, paidAt: { gte: dayStart, lte: dayEnd } }),
    methodTotals(req.prisma, {
      ...baseMatch,
      paidAt: { gte: month.start, lt: month.endExclusive },
    }),
    req.prisma.$queryRaw`
      SELECT to_char(timezone(${IST}, "paidAt"), 'YYYY-MM-DD') AS date,
             method::text AS method,
             SUM(amount)::float AS total,
             COUNT(*)::int AS count
      FROM membership_payments
      WHERE "gymId" = ${gymId}
        AND "paidAt" >= ${month.start}
        AND "paidAt" < ${month.endExclusive}
        ${req.branchFilter.branchId ? Prisma.sql`AND "branchId" = ${req.branchFilter.branchId}` : Prisma.empty}
        ${method ? Prisma.sql`AND method = ${method}::"PaymentMethod"` : Prisma.empty}
      GROUP BY 1, 2
    `,
    req.prisma.membershipPayment.findMany({
      where: { ...baseMatch, paidAt: itemPaidAt },
      include: paymentInclude,
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    }),
  ]);

  const byDay = new Map();
  dailyRows.forEach((row) => {
    const key = row.date;
    const current = byDay.get(key) || emptyTotals();
    const amount = Number(row.total) || 0;
    const count = Number(row.count) || 0;
    if (row.method === 'cash') current.cash += amount;
    if (row.method === 'online') current.online += amount;
    current.total += amount;
    current.count += count;
    byDay.set(key, current);
  });

  let increment = 0;
  const daily = Array.from({ length: month.days }, (_, index) => {
    const date = ymdIst(new Date(month.start.getTime() + index * 86400000));
    const totals = byDay.get(date) || emptyTotals();
    increment += totals.total;
    return {
      _id: date,
      date,
      cash: totals.cash,
      online: totals.online,
      total: totals.total,
      count: totals.count,
      increment,
    };
  });

  res.json({
    enabled: paymentsEnabled(req.gym),
    method: method || 'all',
    date: dayKey,
    month: month.key,
    today: { date: todayKey, ...totalsFromRows(todayRows) },
    selectedDay: hasDate ? { date: dayKey, ...totalsFromRows(dayRows) } : null,
    monthSummary: { month: month.key, ...totalsFromRows(monthRows) },
    daily,
    items: toApiList(items).map(withCollector),
  });
});

exports.listPayments = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req);
  const where = { gymId: req.user.gymId, ...req.branchFilter };
  const method = parsePaymentMethod(req.query.method);
  if (method) where.method = method;
  if (req.query.memberId) where.memberId = req.query.memberId;
  if (req.query.from || req.query.to) {
    where.paidAt = {};
    if (req.query.from) where.paidAt.gte = startOfDay(new Date(req.query.from));
    if (req.query.to) where.paidAt.lte = endOfDay(new Date(req.query.to));
  }

  const [items, total, cashAgg, onlineAgg] = await Promise.all([
    req.prisma.membershipPayment.findMany({
      where,
      include: paymentInclude,
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: limit,
    }),
    req.prisma.membershipPayment.count({ where }),
    req.prisma.membershipPayment.aggregate({
      where: { ...where, method: 'cash' },
      _sum: { amount: true },
    }),
    req.prisma.membershipPayment.aggregate({
      where: { ...where, method: 'online' },
      _sum: { amount: true },
    }),
  ]);

  res.json({
    ...paginated({ items: toApiList(items).map(withCollector), total, page, limit }),
    summary: {
      cashTotal: cashAgg._sum.amount || 0,
      onlineTotal: onlineAgg._sum.amount || 0,
      enabled: paymentsEnabled(req.gym),
    },
  });
});

exports.createPayment = asyncHandler(async (req, res) => {
  if (!paymentsEnabled(req.gym)) {
    return res.status(400).json({ message: 'Enable membership payments in Settings first' });
  }
  const member = await req.prisma.member.findFirst({
    where: { id: req.body.memberId, gymId: req.user.gymId, ...req.branchFilter },
  });
  if (!member) return res.status(404).json({ message: 'Member not found' });

  const method = parsePaymentMethod(req.body.paymentMethod);
  if (!method) return res.status(400).json({ message: 'Select cash or online payment' });

  const item = await req.prisma.membershipPayment.create({
    data: {
      gymId: req.user.gymId,
      memberId: member.id,
      membershipId: req.body.membershipId || member.membershipId || null,
      branchId: member.branchId,
      method,
      amount: parseAmount(req.body.paymentAmount, 0),
      reference: String(req.body.paymentReference || '').trim(),
      notes: String(req.body.paymentNotes || '').trim(),
      paidAt: req.body.paidAt ? new Date(req.body.paidAt) : new Date(),
      recordedByUserId: req.user.userId,
      recordedByRole: req.user.role,
      createdByTrainerId: req.user.role === 'TRAINER' ? req.user.trainerId : null,
    },
  });

  const populated = await req.prisma.membershipPayment.findFirst({
    where: { id: item.id },
    include: paymentInclude,
  });
  res.status(201).json({ item: withCollector(toApi(populated)) });
});
