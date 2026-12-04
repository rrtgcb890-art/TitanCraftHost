'use strict';

function canAccessRecord(record, auth) {
  if (!record || !auth) return false;
  if (auth.kind === 'service') return true;
  return auth.kind === 'user' && typeof auth.userId === 'string' && record.ownerId === auth.userId;
}

function visibleRecords(records, auth) {
  return Object.values(records).filter(record => canAccessRecord(record, auth));
}

module.exports = { canAccessRecord, visibleRecords };
