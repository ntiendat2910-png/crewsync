import { normalizeVi } from "./utils";

export interface VietQRBank {
  code: string;
  shortName: string;
  name: string;
}

export const VIETNAM_BANKS: VietQRBank[] = [
  { code: "VCB", shortName: "Vietcombank", name: "Ngân hàng TMCP Ngoại thương Việt Nam" },
  { code: "TCB", shortName: "Techcombank", name: "Ngân hàng TMCP Kỹ thương Việt Nam" },
  { code: "MB", shortName: "MB Bank", name: "Ngân hàng TMCP Quân đội" },
  { code: "ACB", shortName: "ACB", name: "Ngân hàng TMCP Á Châu" },
  { code: "BIDV", shortName: "BIDV", name: "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam" },
  { code: "ICB", shortName: "VietinBank", name: "Ngân hàng TMCP Công thương Việt Nam" },
  { code: "VPB", shortName: "VPBank", name: "Ngân hàng TMCP Việt Nam Thịnh Vượng" },
  { code: "TPB", shortName: "TPBank", name: "Ngân hàng TMCP Tiên Phong" },
  { code: "STB", shortName: "Sacombank", name: "Ngân hàng TMCP Sài Gòn Thương Tín" },
  { code: "VIB", shortName: "VIB", name: "Ngân hàng TMCP Quốc tế Việt Nam" },
  { code: "HDB", shortName: "HDBank", name: "Ngân hàng TMCP Phát triển Thành phố Hồ Chí Minh" },
  { code: "SHB", shortName: "SHB", name: "Ngân hàng TMCP Sài Gòn - Hà Nội" },
  { code: "MSB", shortName: "MSB", name: "Ngân hàng TMCP Hàng Hải Việt Nam" },
  { code: "OCB", shortName: "OCB", name: "Ngân hàng TMCP Phương Đông" },
  { code: "EIB", shortName: "Eximbank", name: "Ngân hàng TMCP Xuất Nhập khẩu Việt Nam" },
  { code: "LPB", shortName: "LPBank", name: "Ngân hàng TMCP Lộc Phát Việt Nam" },
  { code: "NAB", shortName: "Nam A Bank", name: "Ngân hàng TMCP Nam Á" },
  { code: "VBA", shortName: "Agribank", name: "Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam" },
  { code: "SEAB", shortName: "SeABank", name: "Ngân hàng TMCP Đông Nam Á" },
  { code: "CAKE", shortName: "Cake", name: "Cake by VPBank" },
  { code: "TIMO", shortName: "Timo", name: "Timo by BVBank" },
  { code: "BVBank", shortName: "BVBank", name: "Ngân hàng TMCP Bản Việt" },
  { code: "ABB", shortName: "ABBank", name: "Ngân hàng TMCP An Bình" },
  { code: "KLB", shortName: "KienlongBank", name: "Ngân hàng TMCP Kiên Long" },
  { code: "VBB", shortName: "VietBank", name: "Ngân hàng TMCP Việt Nam Thương Tín" },
  { code: "VAB", shortName: "VietABank", name: "Ngân hàng TMCP Việt Á" },
  { code: "PVCB", shortName: "PVcomBank", name: "Ngân hàng TMCP Đại Chúng Việt Nam" },
  { code: "BAB", shortName: "Bac A Bank", name: "Ngân hàng TMCP Bắc Á" },
  { code: "NCB", shortName: "NCB", name: "Ngân hàng TMCP Quốc Dân" },
  { code: "PBVN", shortName: "PublicBank", name: "Public Bank Vietnam" },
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
  BVBank: ["Bản Việt", "Viet Capital Bank"],
  ABB: ["ABBank", "An Bình"],
  KLB: ["KienlongBank", "Kiên Long"],
  VBB: ["VietBank", "Việt Nam Thương Tín"],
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
  return (value ?? "").replace(/\D/g, "");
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
  if (!bankCode || !accountNumber) return null;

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
