import { z } from "zod";
import type { AoeClientInput } from "../games/aoe-1";

const coordFixed = z.number().int().min(-200000).max(200000);

// playerId is stamped server-side from the verified token; clients may omit it.
export const AoeInputSchema: z.ZodType<AoeClientInput> = z.object({
  type: z.literal("MOVE_ENTITY"),
  playerId: z.string().default(""),
  entityId: z.string().min(1).max(64),
  targetX: coordFixed,
  targetY: coordFixed,
}) as unknown as z.ZodType<AoeClientInput>;
