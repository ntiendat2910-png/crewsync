import { authenticateRequest, jsonError } from "@/lib/server-auth";
import { cleanBankAccountNumber, normalizeVietnamBankCode, validateBankAccountNumber, getVietnamBank } from "@/lib/vietqr";

function isConfigured(value: string): boolean {
  return Boolean(value) && !value.startsWith("PASTE_") && !value.includes("YOUR_");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function POST(request: Request): Promise<Response> {
  const auth = await authenticateRequest(request);
  if (!auth.ok) return jsonError(auth.status, auth.code, auth.message);

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!isRecord(parsed)) return jsonError(400, "BAD_REQUEST", "Dữ liệu gửi lên không hợp lệ.");
    body = parsed;
  } catch {
    return jsonError(400, "BAD_REQUEST", "Dữ liệu gửi lên không hợp lệ.");
  }

  const rawBankCode = typeof body.bankCode === "string" ? body.bankCode.trim() : "";
  const bankCode = normalizeVietnamBankCode(rawBankCode);
  const accountNumber = cleanBankAccountNumber(
    typeof body.accountNumber === "string" ? body.accountNumber : ""
  );
  const bank = getVietnamBank(bankCode);
  if (!bank) return jsonError(400, "INVALID_BANK", "Ngân hàng chưa được hỗ trợ.");
  const accountError = validateBankAccountNumber(accountNumber);
  if (accountError) return jsonError(400, "INVALID_ACCOUNT_NUMBER", accountError);

  const clientId = (process.env.VIETQR_CLIENT_ID ?? "").trim();
  const apiKey = (process.env.VIETQR_API_KEY ?? "").trim();
  if (!isConfigured(clientId) || !isConfigured(apiKey)) {
    return Response.json({
      configured: false,
      supported: true,
      valid: null,
      accountName: null,
      message: "Kiểm tra định dạng hợp lệ — hãy quét thử mã QR bên dưới bằng app ngân hàng để đối chiếu tên chủ tài khoản (miễn phí).",
    });
  }

  if (!bank.lookupSupported) {
    return Response.json({
      configured: true,
      supported: false,
      valid: null,
      accountName: null,
      message: "Ngân hàng này chưa hỗ trợ xác thực STK trực tuyến qua VietQR.",
    });
  }

  let apiResponse: Response;
  try {
    apiResponse = await fetch("https://api.vietqr.io/v2/lookup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-client-id": clientId,
        "x-api-key": apiKey,
      },
      body: JSON.stringify({ bin: bank.bin, accountNumber }),
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });
  } catch (error) {
    console.error(`[CrewSync VietQR] LOOKUP_REQUEST_FAILED · ${error instanceof Error ? error.message : String(error)}`);
    return jsonError(502, "VIETQR_LOOKUP_UNAVAILABLE", "Không kết nối được dịch vụ kiểm tra STK. Hãy thử lại sau.");
  }

  let payload: unknown;
  try {
    payload = await apiResponse.json();
  } catch {
    console.error(`[CrewSync VietQR] INVALID_API_RESPONSE · http=${apiResponse.status}`);
    return jsonError(502, "VIETQR_LOOKUP_INVALID_RESPONSE", "Dịch vụ kiểm tra STK trả dữ liệu không hợp lệ.");
  }

  if (!apiResponse.ok || !isRecord(payload)) {
    console.error(`[CrewSync VietQR] LOOKUP_HTTP_ERROR · http=${apiResponse.status}`);
    return jsonError(502, "VIETQR_LOOKUP_FAILED", "Dịch vụ kiểm tra STK đang gặp lỗi. Hãy thử lại sau.");
  }

  const result = isRecord(payload.data) ? payload.data : null;
  const accountName = typeof result?.accountName === "string" ? result.accountName.trim() : "";
  if (String(payload.code ?? "") !== "00" || !accountName) {
    return Response.json({
      configured: true,
      supported: true,
      valid: false,
      accountName: null,
      message: "Không xác thực được STK này. Hãy kiểm tra lại ngân hàng và số tài khoản.",
    });
  }

  return Response.json({
    configured: true,
    supported: true,
    valid: true,
    accountName,
    message: "STK hợp lệ.",
  });
}
