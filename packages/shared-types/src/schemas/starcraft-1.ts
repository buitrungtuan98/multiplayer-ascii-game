import { z } from "zod";
import type { ScClientInput } from "../games/starcraft-1";

// playerId is stamped server-side from the verified token; clients may omit it.
export const ScInputSchema: z.ZodType<ScClientInput> = z.object({
  type: z.literal("MOVE_ENTITY"),
  playerId: z.string().default(""),
  entityId: z.string().min(1).max(64),
  targetX: z.number().int().min(-200000).max(200000),
  targetY: z.number().int().min(-200000).max(200000),
}) as unknown as z.ZodType<ScClientInput>;
