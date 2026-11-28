export const usd = (n: number | string | null | undefined, dp = 2) => (n == null || n === "" ? "—" : `US$${Number(n).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })}`);
export const units = (base: string | number) => Number(base) / 1e6;
export const kGate = (v: unknown, fmt: (x: any) => string = String) => (v === "<5" || v === null || v === undefined ? "Fewer than 5" : fmt(v));
export const when = (sec: number) => new Date(sec * 1000).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const day = (sec: number) => new Date(sec * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
export const short = (s: string, n = 4) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);
export const clinicName = (n?: string) => (n ?? "Clinic").replace(/\s*\(simulated\)\s*/i, "");
export const isSimulated = (n?: string) => /simulated/i.test(n ?? "");
