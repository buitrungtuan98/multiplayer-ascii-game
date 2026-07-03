import { z } from "zod";
import type { UnoClientInput } from "../games/uno";

const declaredColor = z.enum(["RED", "BLUE", "GREEN", "YELLOW"]);

// playerId is stamped server-side from the verified token; clients may omit it.
export const UnoInputSchema: z.ZodType<UnoClientInput> = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ACT_DRAW"),
    playerId: z.string().default(""),
  }),
  z.object({
    type: z.literal("ACT_DISCARD"),
    playerId: z.string().default(""),
    cardId: z.string().min(1).max(40),
    declaredColor: declaredColor.optional(),
  }),
]) as unknown as z.ZodType<UnoClientInput>;
