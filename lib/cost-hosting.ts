import { z } from "zod";
export const hostingCadences = {
  MONTHLY: "Mensual",
  SEMIANNUAL: "Semestral",
  ANNUAL: "Anual",
} as const;
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (v) =>
      !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
    "Fecha inválida.",
  );
const url = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => {
    if (!v) return true;
    try {
      const u = new URL(v);
      return (
        ["http:", "https:"].includes(u.protocol) && !u.username && !u.password
      );
    } catch {
      return false;
    }
  }, "Usa una URL http o https sin credenciales.");
export const hostingProjectSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(160),
    url,
    accessUrl: url,
  })
  .strict();
export const hostingSchema = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive().nullable(),
    sheetId: z.string().min(1).max(100),
    provider: z.string().trim().min(1).max(160),
    server: z.string().trim().min(1).max(160),
    createdOn: date,
    expiresOn: date,
    price: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
    cadence: z.enum(["MONTHLY", "SEMIANNUAL", "ANNUAL"]),
    projects: z.array(hostingProjectSchema).max(100),
  })
  .strict()
  .refine(
    (v) => v.createdOn <= v.expiresOn,
    "La caducidad debe ser posterior a la creación.",
  )
  .refine(
    (v) => new Set(v.projects.map((p) => p.id)).size === v.projects.length,
    "Hay proyectos repetidos.",
  );
export const hostingAccessSchema = z
  .object({
    server: z
      .object({
        url,
        username: z.string().max(500),
        password: z.string().max(4000),
      })
      .strict(),
    projects: z
      .array(
        z
          .object({
            id: z.uuid(),
            username: z.string().max(500),
            password: z.string().max(4000),
          })
          .strict(),
      )
      .max(100),
  })
  .strict()
  .refine(
    (v) => new Set(v.projects.map((p) => p.id)).size === v.projects.length,
    "Hay accesos repetidos.",
  );
export type Hosting = z.infer<typeof hostingSchema>;
export type HostingAccess = z.infer<typeof hostingAccessSchema>;
export type HostingRow = Hosting & { hasAccess: boolean };
export function monthlyHostingCost(
  price: string,
  cadence: keyof typeof hostingCadences,
) {
  const [whole, fraction = ""] = price.split(".");
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  const divisor = BigInt(
    cadence === "ANNUAL" ? 12 : cadence === "SEMIANNUAL" ? 6 : 1,
  );
  const rounded = (cents + divisor / 2n) / divisor;
  return `${rounded / 100n}.${String(rounded % 100n).padStart(2, "0")}`;
}
