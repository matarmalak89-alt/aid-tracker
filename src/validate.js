'use strict';
// Every value that comes from the user is checked here before it is used.
const AID_TYPES = ['food', 'water', 'hygiene', 'shelter', 'cash'];

class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const bad = (message) => new ApiError(400, 'invalid_input', message);

function text(value, name, max, required = true) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${name} is required`);
    return '';
  }
  if (typeof value !== 'string') throw bad(`${name} must be text`);
  const clean = value.trim();
  if (required && !clean) throw bad(`${name} is required`);
  if (clean.length > max) throw bad(`${name} is too long (max ${max})`);
  return clean;
}

function whole(value, name, min, max) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw bad(`${name} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

function familyId(value) {
  if (typeof value !== 'string' || !/^FAM-\d{4}$/.test(value)) {
    throw bad('familyId must look like FAM-0012');
  }
  return value;
}

function aidType(value) {
  if (!AID_TYPES.includes(value)) throw bad(`aidType must be one of: ${AID_TYPES.join(', ')}`);
  return value;
}

function cycle(value) {
  if (typeof value !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(value)) {
    throw bad('cycle must look like 2027-01');
  }
  return value;
}

function distributionId(value) {
  if (typeof value !== 'string' || !/^FAM-\d{4}_[a-z]+_20\d\d-\d\d$/.test(value)) {
    throw bad('distribution id is not valid');
  }
  return value;
}

module.exports = { AID_TYPES, ApiError, text, whole, familyId, aidType, cycle, distributionId };
