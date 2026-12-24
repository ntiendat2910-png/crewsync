/** Lỗi truy vấn Supabase kèm mã ngắn gọn để log/trả về cho dễ kiểm tra. */
export class DbError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "DbError";
    this.code = code;
  }
}
