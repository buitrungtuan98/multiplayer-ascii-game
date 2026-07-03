import { z } from "zod";
import type { ChickenInvadersClientInput } from "../games/chicken-invaders";

const dx = z.union([z.literal(-1), z.literal(0), z.literal(1)]);

// playerId is stamped server-side from the verified token; clients may omit it.
export const ChickenInvadersInputSchema: z.ZodType<ChickenInvadersClientInput> =
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("MOVE"), playerId: z.string().default(""), dx }),
    z.object({ type: z.literal("FIRE"), playerId: z.string().default("") }),
    z.object({ type: z.literal("USE_MISSILE"), playerId: z.string().default("") }),
  ]) as unknown as z.ZodType<ChickenInvadersClientInput>;
