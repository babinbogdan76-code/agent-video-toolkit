/** Порушення бізнес-правила у чистому розрахунку. Текст призначено для користувача. */
export class DomainError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}
