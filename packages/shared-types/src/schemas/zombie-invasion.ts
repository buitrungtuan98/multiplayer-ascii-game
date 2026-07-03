import { z } from "zod";
import type { ZombieClientInput } from "../games/zombie-invasion";

const dir = z.union([z.literal(-1), z.literal(0), z.literal(1)]);

// playerId is stamped server-side from the verified token; clients may omit it.
export const ZombieInputSchema: z.ZodType<ZombieClientInput> = z.object({
  type: z.literal("MOVE"),
  playerId: z.string().default(""),
  dirX: dir,
  dirY: dir,
}) as unknown as z.ZodType<ZombieClientInput>;
