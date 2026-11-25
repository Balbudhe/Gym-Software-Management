const pad = (n, size = 4) => String(n).padStart(size, '0');

const nextBranchCode = async (prisma, gymId) => {
  const count = await prisma.branch.count({ where: { gymId } });
  return `BR${pad(count + 1, 3)}`;
};

const nextMemberCode = async (prisma, gymId) => {
  const count = await prisma.member.count({ where: { gymId } });
  return `MEM-${pad(count + 1)}`;
};

module.exports = { nextBranchCode, nextMemberCode };
