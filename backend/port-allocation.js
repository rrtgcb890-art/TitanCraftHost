'use strict';

const DEFAULT_START = 25566;
const DEFAULT_END = 25765;

function parsePortRange(startValue, endValue) {
  const start = Number(startValue || DEFAULT_START);
  const end = Number(endValue || DEFAULT_END);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1024 || end > 65535 || start > end) {
    throw new Error('PUBLIC_PORT_RANGE_START/END must define an integer port range from 1024 to 65535.');
  }
  return Object.freeze({ start, end });
}

function allocatePublicPort(records, pendingReservations, start, end) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1024 || end > 65535 || start > end) {
    throw new Error('Invalid public port allocation range.');
  }
  const used = new Set();
  for (const record of Object.values(records || {})) {
    if (Number.isInteger(record?.publicPort)) used.add(record.publicPort);
  }
  const pending = pendingReservations instanceof Map
    ? pendingReservations.values()
    : Object.values(pendingReservations || {});
  for (const reservation of pending) {
    if (Number.isInteger(reservation?.publicPort)) used.add(reservation.publicPort);
  }
  for (let port = start; port <= end; port += 1) {
    if (!used.has(port)) return port;
  }
  const error = new Error('Public game port range is exhausted.');
  error.code = 'PORT_RANGE_EXHAUSTED';
  throw error;
}

module.exports = { allocatePublicPort, parsePortRange, DEFAULT_START, DEFAULT_END };
