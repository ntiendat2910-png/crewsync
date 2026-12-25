import { normalizeVi } from "./utils";

export interface VietQRBank {
  code: string;
  bin: string;
  shortName: string;
  name: string;
  lookupSupported: boolean;
}

export const VIETNAM_BANKS: VietQRBank[] = [
  { code: "VCB", bin: "970436", shortName: "Vietcombank", name: "Ngân hàng TMCP Ngoại thương Việt Nam", lookupSupported: true },
  { code: "TCB", bin: "970407", shortName: "Techcombank", name: "Ngân hàng TMCP Kỹ thương Việt Nam", lookupSupported: true },
  { code: "MB", bin: "970422", shortName: "MBBank", name: "Ngân hàng TMCP Quân đội", lookupSupported: true },
  { code: "ACB", bin: "970416", shortName: "ACB", name: "Ngân hàng TMCP Á Châu", lookupSupported: true },
  { code: "BIDV", bin: "970418", shortName: "BIDV", name: "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam", lookupSupported: true },
  { code: "ICB", bin: "970415", shortName: "VietinBank", name: "Ngân hàng TMCP Công thương Việt Nam", lookupSupported: true },
  { code: "VPB", bin: "970432", shortName: "VPBank", name: "Ngân hàng TMCP Việt Nam Thịnh Vượng", lookupSupported: true },
  { code: "TPB", bin: "970423", shortName: "TPBank", name: "Ngân hàng TMCP Tiên Phong", lookupSupported: true },
  { code: "STB", bin: "970403", shortName: "Sacombank", name: "Ngân hàng TMCP Sài Gòn Tài Lộc", lookupSupported: true },
  { code: "VIB", bin: "970441", shortName: "VIB", name: "Ngân hàng TMCP Quốc tế Việt Nam", lookupSupported: true },
  { code: "HDB", bin: "970437", shortName: "HDBank", name: "Ngân hàng TMCP Phát triển Thành phố Hồ Chí Minh", lookupSupported: true },
  { code: "SHB", bin: "970443", shortName: "SHB", name: "Ngân hàng TMCP Sài Gòn - Hà Nội", lookupSupported: true },
  { code: "MSB", bin: "970426", shortName: "MSB", name: "Ngân hàng TMCP Hàng Hải Việt Nam", lookupSupported: true },
  { code: "OCB", bin: "970448", shortName: "OCB", name: "Ngân hàng TMCP Phương Đông", lookupSupported: true },
  { code: "EIB", bin: "970431", shortName: "Eximbank", name: "Ngân hàng TMCP Xuất Nhập khẩu Việt Nam", lookupSupported: true },
  { code: "LPB", bin: "970449", shortName: "LPBank", name: "Ngân hàng TMCP Lộc Phát Việt Nam", lookupSupported: true },
  { code: "NAB", bin: "970428", shortName: "NamABank", name: "Ngân hàng TMCP Nam Á", lookupSupported: true },
  { code: "VBA", bin: "970405", shortName: "Agribank", name: "Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam", lookupSupported: true },
  { code: "SEAB", bin: "970440", shortName: "SeABank", name: "Ngân hàng TMCP Đông Nam Á", lookupSupported: true },
  { code: "CAKE", bin: "546034", shortName: "CAKE", name: "Ngân hàng số CAKE by VPBank", lookupSupported: true },
  { code: "TIMO", bin: "963388", shortName: "Timo", name: "Ngân hàng số Timo by BVBank", lookupSupported: false },
  { code: "VCCB", bin: "970454", shortName: "BVBank", name: "Ngân hàng TMCP Bản Việt", lookupSupported: true },
  { code: "ABB", bin: "970425", shortName: "ABBANK", name: "Ngân hàng TMCP An Bình", lookupSupported: true },
  { code: "KLB", bin: "970452", shortName: "KienLongBank", name: "Ngân hàng TMCP Kiên Long", lookupSupported: true },
  { code: "VIETBANK", bin: "970433", shortName: "VietBank", name: "Ngân hàng TMCP Việt Nam Thương Tín", lookupSupported: true },
  { code: "VAB", bin: "970427", shortName: "VietABank", name: "Ngân hàng TMCP Việt Á", lookupSupported: true },
  { code: "PVCB", bin: "970412", shortName: "PVcomBank", name: "Ngân hàng TMCP Đại Chúng Việt Nam", lookupSupported: true },
  { code: "BAB", bin: "970409", shortName: "BacABank", name: "Ngân hàng TMCP Bắc Á", lookupSupported: true },
  { code: "NCB", bin: "970419", shortName: "NCB", name: "Ngân hàng TMCP Quốc Dân", lookupSupported: true },
  { code: "PBVN", bin: "970439", shortName: "PublicBank", name: "Ngân hàng TNHH MTV Public Việt Nam", lookupSupported: true },
  { code: "Ubank", bin: "546035", shortName: "Ubank", name: "Ngân hàng số Ubank by VPBank", lookupSupported: true },
];

const bankAliases: Record<string, string[]> = {
  VCB: ["Vietcombank", "Ngoại thương", "Ngân hàng Ngoại thương Việt Nam"],
  TCB: ["Techcombank", "Kỹ thương"],
  MB: ["MB Bank", "MBBank", "Ngân hàng Quân đội"],
  ACB: ["Á Châu"],
  BIDV: ["Đầu tư và Phát triển Việt Nam"],
  ICB: ["VietinBank", "Vietin Bank", "Công thương"],
  VPB: ["VPBank", "Việt Nam Thịnh Vượng"],
  TPB: ["TPBank", "Tiên Phong"],
  STB: ["Sacombank", "Sài Gòn Thương Tín"],
  HDB: ["HDBank", "Phát triển Thành phố Hồ Chí Minh"],
  EIB: ["Eximbank", "Xuất Nhập khẩu"],
  LPB: ["LPBank", "LienVietPostBank", "Liên Việt"],
  NAB: ["Nam A Bank", "Nam Á"],
  VBA: ["Agribank", "Nông nghiệp và Phát triển Nông thôn"],
  SEAB: ["SeABank", "Đông Nam Á"],
  VCCB: ["BVBank", "Bản Việt", "Viet Capital Bank"],
  ABB: ["ABBank", "An Bình"],
  KLB: ["KienlongBank", "Kiên Long"],
  VIETBANK: ["VBB", "VietBank", "Việt Nam Thương Tín"],
  VAB: ["VietABank", "Việt Á"],
  PVCB: ["PVcomBank", "Đại Chúng Việt Nam"],
  BAB: ["Bac A Bank", "Bắc Á"],
  PBVN: ["PublicBank Vietnam"],
};

function bankKey(value: string): string {
  return normalizeVi(value).replace(/[^a-z0-9]/g, "");
}

export function normalizeVietnamBankCode(value: string | null | undefined): string | null {
  const key = bankKey(value ?? "");
  if (!key) return null;
  for (const bank of VIETNAM_BANKS) {
    const aliases = [bank.code, bank.shortName, bank.name, ...(bankAliases[bank.code] ?? [])];
    if (aliases.some((alias) => {
      const aliasKey = bankKey(alias);
      return aliasKey === key || (aliasKey.length > 3 && key.includes(aliasKey));
    })) return bank.code;
  }
  return null;
}

export function getVietnamBank(value: string | null | undefined): VietQRBank | null {
  const code = normalizeVietnamBankCode(value);
  return VIETNAM_BANKS.find((bank) => bank.code === code) ?? null;
}

export function cleanBankAccountNumber(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, "");
}

export function validateBankAccountNumber(value: string | null | undefined): string | null {
  const accountNumber = cleanBankAccountNumber(value);
  if (!accountNumber) return null;
  if (accountNumber.length < 6) return "Số tài khoản cần có ít nhất 6 ký tự.";
  if (accountNumber.length > 25) return "Số tài khoản không được dài quá 25 ký tự.";
  if (!/^[a-zA-Z0-9]+$/.test(accountNumber)) return "Số tài khoản chỉ được chứa chữ cái và chữ số.";
  return null;
}

export function formatVietQRAddInfo(value: string | null | undefined): string {
  return normalizeVi(value ?? "")
    .replace(/[^a-z0-9 -]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 50);
}

export function formatVietQRAccountName(value: string | null | undefined): string {
  return normalizeVi(value ?? "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, 100);
}

export interface VietQRImageOptions {
  bankName: string;
  accountNumber: string;
  accountName?: string | null;
  amount?: number;
  addInfo?: string | null;
}

export function createVietQRImageUrl(options: VietQRImageOptions): string | null {
  const bankCode = normalizeVietnamBankCode(options.bankName);
  const accountNumber = cleanBankAccountNumber(options.accountNumber);
  if (!bankCode || !accountNumber || validateBankAccountNumber(accountNumber)) return null;

  const query: string[] = [];
  const rawAmount = Number(options.amount);
  const amount = Number.isFinite(rawAmount) ? Math.round(rawAmount) : 0;
  const addInfo = formatVietQRAddInfo(options.addInfo);
  const accountName = formatVietQRAccountName(options.accountName);
  if (amount > 0) query.push(`amount=${amount}`);
  if (addInfo) query.push(`addInfo=${encodeURIComponent(addInfo)}`);
  if (accountName) query.push(`accountName=${encodeURIComponent(accountName)}`);
  const suffix = query.length ? `?${query.join("&")}` : "";
  return `https://img.vietqr.io/image/${encodeURIComponent(bankCode)}-${encodeURIComponent(accountNumber)}-compact2.png${suffix}`;
}
