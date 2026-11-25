const asyncHandler = require('../utils/asyncHandler');
const { parsePagination, paginated } = require('../utils/pagination');
const { buildMemberQuery, createAdmission, memberInclude } = require('./memberController');
const { toApiList } = require('../utils/serialize');

exports.listAdmissions = asyncHandler(async (req, res) => {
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

  res.json(paginated({ items: toApiList(items), total, page, limit }));
});

exports.createAdmission = asyncHandler(async (req, res) => {
  const item = await createAdmission(req);
  res.status(201).json({ item });
});
