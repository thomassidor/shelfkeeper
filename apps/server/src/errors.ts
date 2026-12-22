// Every error leaves the API as { error: { code, message } } with a Danish message.
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const stillReading = () => new ApiFailure(409, 'still_reading', 'Varen bliver stadig aflæst. Prøv igen om lidt.');
export const notFound = (what = 'Varen') => new ApiFailure(404, 'not_found', `${what} findes ikke`);
