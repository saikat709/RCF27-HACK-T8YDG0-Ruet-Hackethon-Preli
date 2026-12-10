/** An expected failure that maps to an HTTP status and a graded error code. */
export class AppError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
