const RELATION_TO_FK = {
  branch: 'branchId',
  createdByTrainer: 'createdByTrainerId',
  assignedTrainer: 'assignedTrainerId',
  membership: 'membershipId',
  membershipPlan: 'membershipPlanId',
  trainer: 'trainerId',
  member: 'memberId',
  user: 'userId',
  gym: 'gymId',
  recordedByUser: 'recordedByUserId',
  actorUser: 'actorUserId',
};

const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !(value instanceof Date) &&
  !Array.isArray(value) &&
  !(typeof value.toNumber === 'function');

const serializeValue = (value) => {
  if (value == null) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value.toNumber === 'function') return value.toNumber();
  if (Array.isArray(value)) return value.map(serializeValue);
  if (isPlainObject(value)) return toApi(value);
  return value;
};

/**
 * Convert a Prisma document (optionally with includes) into a mongoose-like API shape:
 * - adds `_id` from `id` (keeps `id` too)
 * - Dates → ISO strings
 * - included relations remapped onto FK field names (branch → branchId object)
 */
const toApi = (doc) => {
  if (doc == null) return doc;
  if (doc instanceof Date) return doc.toISOString();
  if (Array.isArray(doc)) return doc.map(toApi);
  if (!isPlainObject(doc)) return doc;

  const out = {};
  const relationEntries = [];

  for (const [key, value] of Object.entries(doc)) {
    if (value === undefined) continue;
    if (RELATION_TO_FK[key]) {
      relationEntries.push([key, value]);
      continue;
    }
    out[key] = serializeValue(value);
  }

  // Apply relations last so populated objects replace scalar FK ids
  for (const [key, value] of relationEntries) {
    const fkName = RELATION_TO_FK[key];
    if (isPlainObject(value)) {
      out[fkName] = toApi(value);
    } else if (value == null && out[fkName] === undefined) {
      out[fkName] = null;
    }
  }

  if (out.id != null && out._id == null) {
    out._id = out.id;
  }

  return out;
};

const toApiList = (arr) => (Array.isArray(arr) ? arr.map(toApi) : []);

/** Map included Prisma relations onto mongoose-style FK field names before toApi. */
const withPopulated = (doc, map = {}) => {
  if (!doc) return doc;
  const next = { ...doc };
  for (const [relationKey, fkKey] of Object.entries(map)) {
    if (Object.prototype.hasOwnProperty.call(next, relationKey)) {
      next[fkKey] = next[relationKey];
      delete next[relationKey];
    }
  }
  return next;
};

module.exports = { toApi, toApiList, withPopulated, RELATION_TO_FK };
