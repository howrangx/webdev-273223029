// An error a caller can show as is: an HTTP status, a sentence a person can read, and an optional short code for a redirect.
class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

module.exports = { AppError };
