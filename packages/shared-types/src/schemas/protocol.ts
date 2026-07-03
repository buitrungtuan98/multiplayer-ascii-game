// Zod validation for the client→server protocol envelope (STANDARDS §8: all inbound
// messages are schema-validated before reaching game logic).

import { z } from "zod";

export const ClientFrameSchema = z.discriminatedUnion("t", [
  z.object({ t: z.literal("INPUT"), d: z.unknown() }),
  z.object({ t: z.literal("START") }).strict(),
  z.object({ t: z.literal("PONG") }).strict(),
]);

export type ParsedClientFrame = z.infer<typeof ClientFrameSchema>;
