import { z } from "zod";
import type { ZombieClientInput } from "../games/zombie-invasion";

const dir = z.union([z.literal(-1), z.literal(0), z.literal(1)]);
// Fixed-point world coordinate — generous bound (2× the 100k map) so a slightly
// off-screen aim point is not a protocol violation; the engine clamps range anyway.
const coord = z.number().int().min(-200_000).max(200_000);

// playerId is stamped server-side from the verified token; clients may omit it.
export const ZombieInputSchema: z.ZodType<ZombieClientInput> = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("MOVE"),
    playerId: z.string().default(""),
    dirX: dir,
    dirY: dir,
  }),
  z.object({
    type: z.literal("SHOOT"),
    playerId: z.string().default(""),
    targetX: coord,
    targetY: coord,
  }),
]) as unknown as z.ZodType<ZombieClientInput>;
