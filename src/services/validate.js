const { AppError } = require('./errors');

// A positive whole number that fits both a JavaScript number and a bigint column.
const ID_SHAPE = /^[1-9]\d{0,15}$/;
// An ISO 8601 date and time that names its offset, so the server never guesses a time zone.
const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

// Returns value as an id number, or throws an AppError with this status and sentence.
function parseId(value, status, message) {
  const text = String(value);
  if (!ID_SHAPE.test(text) || !Number.isSafeInteger(Number(text))) {
    throw new AppError(status, message);
  }
  return Number(text);
}

// Returns the trimmed text, or throws 400 when it is missing, blank or longer than max characters.
function requiredText(value, label, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    throw new AppError(400, `Enter a ${label}.`);
  }
  if (text.length > max) {
    throw new AppError(400, `Keep the ${label} to at most ${max} characters.`);
  }
  return text;
}

// Returns a boolean as is, or throws 400 with this sentence.
function requiredBoolean(value, message) {
  if (typeof value !== 'boolean') {
    throw new AppError(400, message);
  }
  return value;
}

// Returns a Date for an ISO time with an offset that lies in the future, or throws 400.
function futureTime(value) {
  const time = typeof value === 'string' && ISO_WITH_OFFSET.test(value) ? new Date(value) : null;
  if (!time || Number.isNaN(time.getTime())) {
    throw new AppError(400, 'Enter the start as a date and time.');
  }
  if (time.getTime() <= Date.now()) {
    throw new AppError(400, 'Choose a start time in the future.');
  }
  return time;
}

module.exports = { parseId, requiredText, requiredBoolean, futureTime };
