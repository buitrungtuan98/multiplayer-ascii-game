import { z } from "zod";
import type { AoeClientInput } from "../games/aoe-1";

const coordFixed = z.number().int().min(-200000).max(200000);
const entityId = z.string().min(1).max(64);

// playerId is stamped server-side from the verified token; clients may omit it.
export const AoeInputSchema: z.ZodType<AoeClientInput> = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("MOVE_ENTITY"),
    playerId: z.string().default(""),
    entityId,
    targetX: coordFixed,
    targetY: coordFixed,
  }),
  z.object({
    type: z.literal("GATHER"),
    playerId: z.string().default(""),
    entityId,
    resourceId: entityId,
  }),
  z.object({
    type: z.literal("ATTACK_ENTITY"),
    playerId: z.string().default(""),
    entityId,
    targetId: entityId,
  }),
  z.object({
    type: z.literal("TRAIN"),
    playerId: z.string().default(""),
    unit: z.enum(["VILLAGER", "CLUBMAN"]),
  }),
]) as unknown as z.ZodType<AoeClientInput>;
