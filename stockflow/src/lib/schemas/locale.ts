import { z } from "zod";
import uk from "zod/v4/locales/uk.js";

/** Повідомлення, для яких у схемі немає власного тексту, теж українською. */
z.config(uk());
