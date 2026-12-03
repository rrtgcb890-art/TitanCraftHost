'use strict';

function allocationError(records, auth, requestedMb, limits) {
  const all = Object.values(records);
  if (all.length >= limits.maxServers) return 'Host server limit reached.';
  const totalMemory = all.reduce((sum, record) => sum + Number(record.memoryMb || 0), 0);
  if (totalMemory + requestedMb > limits.maxTotalMemoryMb) return 'Host memory allocation limit reached.';
  if (auth.kind === 'user') {
    const owned = all.filter(record => record.ownerId === auth.userId);
    if (owned.length >= limits.maxServersPerUser) return 'Your server limit is ' + limits.maxServersPerUser + ' servers.';
    const userMemory = owned.reduce((sum, record) => sum + Number(record.memoryMb || 0), 0);
    if (userMemory + requestedMb > limits.maxMemoryPerUserMb) return 'Your memory allocation limit is ' + limits.maxMemoryPerUserMb + ' MB.';
  }
  return null;
}

module.exports = { allocationError };
