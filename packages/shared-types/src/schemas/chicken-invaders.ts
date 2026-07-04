import { z } from "zod";
import type { ChickenInvadersClientInput } from "../games/chicken-invaders";

const dir = z.union([z.literal(-1), z.literal(0), z.literal(1)]);

// playerId is stamped server-side from the verified token; clients may omit it.
export const ChickenInvadersInputSchema: z.ZodType<ChickenInvadersClientInput> =
  z.discriminatedUnion("type", [
    // Legacy nudge — kept one release for cached bundles and the pre-4B bot.
    z.object({ type: z.literal("MOVE"), playerId: z.string().default(""), dx: dir }),
    z.object({ type: z.literal("MOVE_DIR"), playerId: z.string().default(""), dir }),
    z.object({
      type: z.literal("MOVE_TO"), playerId: z.string().default(""),
      x: z.number().int().min(0).max(1_000_000),
    }),
    z.object({ type: z.literal("FIRE"), playerId: z.string().default("") }),
    z.object({ type: z.literal("SET_AUTOFIRE"), playerId: z.string().default(""), on: z.boolean() }),
    z.object({ type: z.literal("USE_MISSILE"), playerId: z.string().default("") }),
  ]) as unknown as z.ZodType<ChickenInvadersClientInput>;
