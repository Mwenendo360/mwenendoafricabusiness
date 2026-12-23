import { createServerFn } from "@tanstack/react-start";
import { readBillionaireIndex } from "./billionaire-index.server";

/** Public: the Mwenendo Billionaire Index as last updated. */
export const getBillionaireIndex = createServerFn({ method: "GET" }).handler(async () =>
  readBillionaireIndex(),
);
